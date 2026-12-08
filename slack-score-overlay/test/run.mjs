// End-to-end check: loads the built extension into Chromium, serves a Slack-shaped page at
// app.slack.com, answers the Claude API call with a canned stream, and walks the whole
// flow from picking a person to the rendered score. No network and no API key needed.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1';

const here = path.dirname(fileURLToPath(import.meta.url));
const extension = path.resolve(here, '..');
const out = path.join(here, 'out');
mkdirSync(out, { recursive: true });

const judgement = {
	enough_evidence: true,
	responses_scored: 4,
	dimensions: {
		relevance: { score: 9, why: 'Each reply goes straight at the question asked.' },
		substance: { score: 8, why: 'Names the cause, the command and the version that fixes it.' },
		actionability: {
			score: 7,
			why: 'Two replies give a concrete next step; one leaves Tom searching.'
		},
		clarity: { score: 9, why: 'Short and unambiguous.' }
	},
	summary:
		'Dana diagnoses problems quickly and usually hands over the exact fix. The one weak spot is a vague pointer to the infra repo.',
	strongest_message_id: 'm3',
	weakest_message_id: 'm8'
};
// 0.3*9 + 0.3*8 + 0.25*7 + 0.15*9 = 8.2
const expectedOverall = '82';

const sse = (events) =>
	events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
const cannedStream = sse([
	{
		type: 'message_start',
		message: {
			id: 'msg_test',
			type: 'message',
			role: 'assistant',
			model: 'claude-opus-5-5',
			content: [],
			stop_reason: null,
			stop_sequence: null,
			usage: { input_tokens: 1, output_tokens: 1 }
		}
	},
	{ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
	{
		type: 'content_block_delta',
		index: 0,
		delta: { type: 'text_delta', text: JSON.stringify(judgement) }
	},
	{ type: 'content_block_stop', index: 0 },
	{
		type: 'message_delta',
		delta: { stop_reason: 'end_turn', stop_sequence: null },
		usage: { output_tokens: 1 }
	},
	{ type: 'message_stop' }
]);

const profile = mkdtempSync(path.join(tmpdir(), 'slack-score-'));
const context = await chromium.launchPersistentContext(profile, {
	channel: 'chromium',
	viewport: { width: 1180, height: 720 },
	deviceScaleFactor: 2,
	args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`]
});

let apiRequest = null;
try {
	await context.route('https://app.slack.com/**', (route) =>
		route.fulfill({ contentType: 'text/html', body: readFileSync(path.join(here, 'fixture.html')) })
	);
	await context.route('https://api.anthropic.com/**', (route) => {
		apiRequest = { headers: route.request().headers(), body: route.request().postDataJSON() };
		return route.fulfill({ contentType: 'text/event-stream', body: cannedStream });
	});

	const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
	const page = await context.newPage();
	await page.goto('https://app.slack.com/client/T1/C1');

	const overlay = page.locator('#slack-score-overlay');
	const pickDana = async () => {
		await overlay.locator('.launcher, .btn:has-text("Pick someone else")').first().click();
		// A follow-up message with no sender shown: the author has to be carried forward.
		await page.getByText('make rotate-pull-secret').hover();
		await page.getByText('make rotate-pull-secret').click();
	};

	// 1. Picking resolves the author and counts their messages.
	await pickDana();
	await page.screenshot({ path: path.join(out, '1-confirm.png') });
	await assert.doesNotReject(overlay.locator('h2', { hasText: 'Dana Reyes' }).waitFor());
	assert.match(
		await overlay.locator('.body p').first().innerText(),
		/5 messages from Dana Reyes, out of 10 on screen in #platform-help/
	);

	// 2. Without a key, nothing is sent and the panel asks for one.
	await overlay.getByRole('button', { name: 'Score replies' }).click();
	await overlay.getByText('API key needed').waitFor();
	assert.equal(apiRequest, null, 'no API call without a key');

	// 3. With a key, the transcript goes to Claude and the score renders.
	await worker.evaluate(() => chrome.storage.local.set({ apiKey: 'sk-ant-test' }));
	await overlay.getByRole('button', { name: 'Try again' }).click();
	await overlay.locator('.ring strong').waitFor();
	assert.equal(await overlay.locator('.ring strong').innerText(), expectedOverall);
	assert.equal(await overlay.locator('.dims li').count(), 4);
	assert.match(await overlay.locator('.quote').first().innerText(), /make rotate-pull-secret/);
	assert.match(await overlay.locator('.quote').nth(1).innerText(), /somewhere in the infra repo/);

	assert.ok(apiRequest, 'API was called');
	assert.equal(apiRequest.headers.authorization, 'Bearer sk-ant-test');
	assert.equal(apiRequest.body.model, 'claude-opus-5-5');
	assert.equal(apiRequest.body.stream, true);
	assert.equal(apiRequest.body.output_config.format.type, 'json_schema');
	const sent = JSON.parse(apiRequest.body.messages[0].content.split('\n\n').slice(1).join('\n\n'));
	assert.equal(sent.messages.length, 10);
	assert.deepEqual(
		sent.messages.filter((m) => m.is_target).map((m) => m.id),
		['m2', 'm3', 'm6', 'm8', 'm9']
	);
	await page.screenshot({ path: path.join(out, '2-result.png') });

	// 4. Escape leaves pick mode and Slack gets its clicks back.
	await overlay.getByRole('button', { name: 'Close' }).click();
	await overlay.locator('.launcher').click();
	await page.keyboard.press('Escape');
	await overlay.locator('.launcher').waitFor();
	assert.equal(await overlay.locator('.hint').count(), 0);

	console.log('ok: pick, no-key guard, scoring, and cancel all behave');
} finally {
	await context.close();
	rmSync(profile, { recursive: true, force: true });
}
