// End-to-end check of the whole chain, with nothing mocked inside it:
//
//   signed Slack events -> the Worker (run locally by wrangler, real D1 database)
//     -> scheduled scoring -> the built extension in Chromium -> badges and panel
//
// Only the two outside services are stand-ins: a local server plays the Claude API and
// Slack's users.info. No keys and no network are needed.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1';

const here = path.dirname(fileURLToPath(import.meta.url));
const extension = path.resolve(here, '..');
const serverDir = path.join(extension, 'server');
const wrangler = path.join(serverDir, 'node_modules', '.bin', 'wrangler');
const out = path.join(here, 'out');
mkdirSync(out, { recursive: true });

const SIGNING_SECRET = 'test-signing-secret';
const ACCESS_TOKEN = 'test-access-token';
const WORKER_PORT = 8791;
const worker = `http://127.0.0.1:${WORKER_PORT}`;

const NAMES = { U1: 'Dana Reyes', U2: 'Priya Shah', U3: 'Tom Okafor' };
// The same conversation test/fixture.html renders, as Slack would deliver it.
const CONVERSATION = [
	[
		'U2',
		'Staging deploys are failing with "image pull backoff" since this morning. Anyone know what changed?'
	],
	['U1', 'The registry token rotated at 9am. Staging still has the old pull secret.'],
	[
		'U1',
		'Run `make rotate-pull-secret ENV=staging` and redeploy. Takes about two minutes. Runbook: <https://wiki.acme.test/registry-rotation>'
	],
	['U2', 'That fixed it, thank you!'],
	['U3', 'Is it safe to bump the node pool to 1.31 this week?'],
	[
		'U1',
		'Not yet <@U3>. The ingress controller we pin breaks on 1.31, the fix lands in 4.12. I would wait for that, should be next Tuesday.'
	],
	['U3', 'ok. where do I see which version we pin?'],
	['U1', 'somewhere in the infra repo I think'],
	['U1', 'anyone up for lunch at 12:30?'],
	['U2', 'yes!']
];
const T0 = Math.floor(Date.now() / 1000) - 3600;
const tsOf = (i) => `${T0 + i * 90}.000100`;

// --- Stand-in for the Claude API and Slack's users.info ---------------------------------

const claudeRequests = [];
const sse = (events) =>
	events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');

function judgementFor(body) {
	const transcript = JSON.parse(body.messages[0].content.split('\n\n').slice(1).join('\n\n'));
	const idOf = (needle) => transcript.messages.find((m) => m.text.includes(needle))?.id ?? '';
	// The first run scores 82 (0.3*9 + 0.3*8 + 0.25*7 + 0.15*9 = 8.2); later runs score 90.
	const [relevance, substance, actionability, clarity] =
		claudeRequests.length === 1 ? [9, 8, 7, 9] : [9, 9, 9, 9];
	return {
		enough_evidence: true,
		responses_scored: transcript.messages.filter((m) => m.is_target).length - 1,
		dimensions: {
			relevance: { score: relevance, why: 'Each reply goes straight at the question asked.' },
			substance: { score: substance, why: 'Names the cause, the command and the fix version.' },
			actionability: { score: actionability, why: 'Most replies give a concrete next step.' },
			clarity: { score: clarity, why: 'Short and unambiguous.' }
		},
		summary: 'Dana diagnoses problems quickly and usually hands over the exact fix.',
		strongest_message_id: idOf('make rotate-pull-secret'),
		weakest_message_id: idOf('somewhere in the infra repo')
	};
}

const outside = createServer((req, res) => {
	const url = new URL(req.url, 'http://x');
	if (url.pathname.endsWith('/users.info')) {
		const name = NAMES[url.searchParams.get('user')];
		res.setHeader('content-type', 'application/json');
		return res.end(JSON.stringify(name ? { ok: true, user: { real_name: name } } : { ok: false }));
	}
	let raw = '';
	req.on('data', (chunk) => (raw += chunk));
	req.on('end', () => {
		const body = JSON.parse(raw);
		claudeRequests.push({ headers: req.headers, body });
		res.setHeader('content-type', 'text/event-stream');
		res.end(
			sse([
				{
					type: 'message_start',
					message: {
						id: 'msg_test',
						type: 'message',
						role: 'assistant',
						model: body.model,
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
					delta: { type: 'text_delta', text: JSON.stringify(judgementFor(body)) }
				},
				{ type: 'content_block_stop', index: 0 },
				{
					type: 'message_delta',
					delta: { stop_reason: 'end_turn', stop_sequence: null },
					usage: { output_tokens: 1 }
				},
				{ type: 'message_stop' }
			])
		);
	});
});
await new Promise((resolve) => outside.listen(0, '127.0.0.1', resolve));
const outsideUrl = `http://127.0.0.1:${outside.address().port}`;

// --- The Worker, run locally ------------------------------------------------------------

const state = mkdtempSync(path.join(tmpdir(), 'slack-score-d1-'));
execFileSync(
	wrangler,
	['d1', 'migrations', 'apply', 'slack_scores', '--local', '--persist-to', state],
	{
		cwd: serverDir,
		stdio: 'ignore'
	}
);
const vars = {
	ANTHROPIC_API_KEY: 'sk-ant-test',
	ANTHROPIC_BASE_URL: outsideUrl,
	SLACK_API_URL: outsideUrl,
	SLACK_BOT_TOKEN: 'xoxb-test',
	SLACK_SIGNING_SECRET: SIGNING_SECRET,
	ACCESS_TOKEN
};
const wranglerDev = spawn(
	wrangler,
	[
		'dev',
		'--test-scheduled',
		'--port',
		String(WORKER_PORT),
		'--persist-to',
		state,
		...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`])
	],
	{ cwd: serverDir, stdio: ['ignore', 'pipe', 'pipe'], detached: true }
);
await new Promise((resolve, reject) => {
	const timer = setTimeout(() => reject(new Error('wrangler dev did not start')), 60_000);
	wranglerDev.stdout.on('data', (chunk) => {
		if (String(chunk).includes('Ready on')) {
			clearTimeout(timer);
			resolve();
		}
	});
	wranglerDev.on('exit', (code) => reject(new Error(`wrangler dev exited with ${code}`)));
});

function slackEvent(event, { secret = SIGNING_SECRET } = {}) {
	const body = JSON.stringify(
		event.type === 'url_verification' ? event : { type: 'event_callback', event }
	);
	const timestamp = String(Math.floor(Date.now() / 1000));
	const signature =
		'v0=' + createHmac('sha256', secret).update(`v0:${timestamp}:${body}`).digest('hex');
	return fetch(`${worker}/slack/events`, {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			'x-slack-request-timestamp': timestamp,
			'x-slack-signature': signature
		},
		body
	});
}

const api = (pathname, init = {}) =>
	fetch(worker + pathname, {
		...init,
		headers: { authorization: `Bearer ${ACCESS_TOKEN}`, ...init.headers }
	});

async function runScoring() {
	await fetch(`${worker}/__scheduled?cron=*+*+*+*+*`);
}

async function until(check, what) {
	for (let i = 0; i < 100; i++) {
		const value = await check();
		if (value) return value;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	throw new Error(`timed out waiting for ${what}`);
}

const profile = mkdtempSync(path.join(tmpdir(), 'slack-score-'));
let context;
try {
	// 1. The server only accepts events Slack signed, and scores only with the token.
	assert.equal((await slackEvent({ type: 'message' }, { secret: 'wrong' })).status, 401);
	const challenge = await slackEvent({ type: 'url_verification', challenge: 'abc123' });
	assert.deepEqual(await challenge.json(), { challenge: 'abc123' });
	assert.equal((await fetch(`${worker}/api/scores`)).status, 401);
	assert.deepEqual(await (await api('/api/scores')).json(), { people: [] });

	// 2. A conversation arrives, including an edit, a delete and a bot message.
	for (const [i, [user, text]] of CONVERSATION.entries()) {
		const response = await slackEvent({ type: 'message', channel: 'C1', user, text, ts: tsOf(i) });
		assert.equal(response.status, 200);
	}
	await slackEvent({ type: 'message', channel: 'C1', user: 'U3', text: 'oops', ts: tsOf(20) });
	await slackEvent({
		type: 'message',
		subtype: 'message_deleted',
		channel: 'C1',
		deleted_ts: tsOf(20)
	});
	await slackEvent({
		type: 'message',
		channel: 'C1',
		bot_id: 'B1',
		text: 'deploy bot',
		ts: tsOf(21)
	});
	await slackEvent({
		type: 'message',
		subtype: 'message_changed',
		channel: 'C1',
		message: { user: 'U2', text: 'yes! see you there', ts: tsOf(9) }
	});

	// 3. The extension starts with nobody tracked.
	context = await chromium.launchPersistentContext(profile, {
		channel: 'chromium',
		viewport: { width: 1180, height: 760 },
		deviceScaleFactor: 2,
		args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`]
	});
	await context.route('https://app.slack.com/**', (route) =>
		route.fulfill({ contentType: 'text/html', body: readFileSync(path.join(here, 'fixture.html')) })
	);
	const background = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
	const page = await context.newPage();
	await page.goto('https://app.slack.com/client/T1/C1');
	const overlay = page.locator('#slack-score-overlay');
	const badges = page.locator('[data-score-overlay-badge]');

	await overlay.getByRole('button', { name: 'Reply scores' }).click();
	await overlay.getByText('Setup needed').waitFor();
	await background.evaluate((settings) => chrome.storage.local.set(settings), {
		serverUrl: worker + '/',
		accessToken: ACCESS_TOKEN
	});
	await overlay.getByRole('button', { name: 'Try again' }).click();
	await overlay.getByText('Nobody is tracked yet').waitFor();
	assert.equal(await badges.count(), 0);

	// 4. Track Dana by clicking one of her follow-up messages, which shows no name.
	await overlay.getByRole('button', { name: 'Track someone' }).click();
	await page.getByText('make rotate-pull-secret').hover();
	await page.getByText('make rotate-pull-secret').click();
	await overlay.getByRole('button', { name: 'Track Dana Reyes' }).click();
	await overlay.getByText('Scoring now').waitFor();
	assert.equal(await badges.count(), 3, 'a badge beside each of her visible names');
	assert.deepEqual(await badges.allInnerTexts(), ['…', '…', '…']);

	// 5. The scheduled run scores her and the overlay picks it up.
	await runScoring();
	await until(
		async () => (await (await api('/api/scores')).json()).people[0]?.score,
		'first score'
	);
	await overlay.getByRole('button', { name: 'Close' }).click();
	await overlay.getByRole('button', { name: 'Reply scores' }).click();
	await overlay
		.locator('.row', { hasText: 'Dana Reyes' })
		.locator('.chip', { hasText: '82' })
		.waitFor();
	await overlay.locator('.row').click();
	assert.equal(await overlay.locator('.ring strong').innerText(), '82');
	assert.equal(await overlay.locator('.dims li').count(), 4);
	assert.match(await overlay.locator('.quote').first().innerText(), /make rotate-pull-secret/);
	assert.match(await overlay.locator('.quote').nth(1).innerText(), /somewhere in the infra repo/);
	assert.deepEqual(await badges.allInnerTexts(), ['82', '82', '82']);

	// What Claude was sent: the stored conversation, names resolved, edits applied.
	assert.equal(claudeRequests.length, 1);
	const { headers, body } = claudeRequests[0];
	assert.equal(headers.authorization, 'Bearer sk-ant-test');
	assert.equal(body.model, 'claude-opus-5-5');
	assert.equal(body.output_config.format.type, 'json_schema');
	const sent = JSON.parse(body.messages[0].content.split('\n\n').slice(1).join('\n\n'));
	assert.equal(sent.target, 'Dana Reyes');
	assert.equal(sent.messages.length, 10, 'deleted and bot messages are not stored');
	assert.deepEqual(
		sent.messages.filter((m) => m.is_target).map((m) => m.id),
		['m2', 'm3', 'm6', 'm8', 'm9']
	);
	assert.match(sent.messages[5].text, /^Not yet @Tom Okafor\./);
	assert.match(sent.messages[2].text, /Runbook: https:\/\/wiki\.acme\.test\/registry-rotation$/);
	assert.equal(sent.messages[9].text, 'yes! see you there');
	assert.equal(sent.messages[0].author, 'Priya Shah');

	// 6. Nothing new means no new spend; a new message means a new score and a trend.
	await runScoring();
	await new Promise((resolve) => setTimeout(resolve, 500));
	assert.equal(claudeRequests.length, 1, 'no re-score without new messages');

	await slackEvent({
		type: 'message',
		channel: 'C1',
		user: 'U1',
		text: 'Found it: the pin is in infra/helm/ingress/Chart.yaml, line 12.',
		ts: tsOf(30),
		thread_ts: tsOf(6)
	});
	await runScoring();
	await until(
		async () => (await (await api('/api/scores')).json()).people[0].history.length === 2,
		'second score'
	);
	await overlay.getByRole('button', { name: 'Back to everyone' }).click();
	await overlay.getByRole('button', { name: 'Close' }).click();
	await overlay.getByRole('button', { name: 'Reply scores' }).click();
	await overlay.locator('.chip', { hasText: '90' }).waitFor();
	await overlay.locator('.row').click();
	await overlay.locator('.trend polyline').waitFor();
	await badges.first().getByText('90').waitFor();
	const second = JSON.parse(
		claudeRequests[1].body.messages[0].content.split('\n\n').slice(1).join('\n\n')
	);
	assert.equal(second.messages.at(-1).thread, 'm7', 'thread replies point at their parent');
	await page.screenshot({ path: path.join(out, 'tracking.png') });

	// 7. A second person opens Slack in a differently sized window. What one draws on a
	//    message, the other sees on the same message, while it is being drawn.
	const page2 = await context.newPage();
	await page2.setViewportSize({ width: 860, height: 620 });
	await page2.goto('https://app.slack.com/client/T1/C1');
	const overlay2 = page2.locator('#slack-score-overlay');
	const ink = overlay.locator('.ink path');
	const ink2 = overlay2.locator('.ink path');
	const target = 'The registry token rotated';
	// Where an ink path sits relative to the message it should be attached to.
	const inkOverMessage = (p) =>
		p.evaluate((text) => {
			const path = document
				.querySelector('#slack-score-overlay')
				.shadowRoot.querySelector('.ink path');
			const message = [...document.querySelectorAll('[data-qa="message_container"]')].find((el) =>
				el.textContent.includes(text)
			);
			const a = path.getBoundingClientRect();
			const b = message.getBoundingClientRect();
			return {
				left: (a.left - b.left) / b.width,
				right: (a.right - b.left) / b.width,
				top: (a.top - b.top) / b.height,
				bottom: (a.bottom - b.top) / b.height
			};
		}, target);
	const near = (actual, expected) =>
		assert.ok(Math.abs(actual - expected) < 0.03, `${actual} ≈ ${expected}`);

	await page.bringToFront();
	await overlay.getByRole('button', { name: 'Close' }).click();
	await overlay.getByRole('button', { name: 'Draw together' }).click();
	await overlay.getByText('2 here').waitFor();
	await overlay.getByRole('button', { name: 'Yellow' }).click();

	const message = await page
		.locator('[data-qa="message_container"]', { hasText: target })
		.boundingBox();
	const at = (fx, fy) => [message.x + fx * message.width, message.y + fy * message.height];
	await page.mouse.move(...at(0.1, 0.2));
	await page.mouse.down();
	await page.mouse.move(...at(0.3, 0.8), { steps: 8 });
	await page.waitForTimeout(150);

	await page2.bringToFront();
	await ink2.waitFor(); // still mid-stroke on the first page
	assert.equal(await ink2.getAttribute('stroke'), '#ffd23f');

	await page.bringToFront();
	await page.mouse.move(...at(0.6, 0.2), { steps: 8 });
	await page.mouse.up();
	await ink.waitFor();

	await page2.bringToFront();
	await page2.waitForTimeout(300); // let the finished stroke arrive
	for (const p of [page, page2]) {
		await p.bringToFront();
		const where = await inkOverMessage(p);
		near(where.left, 0.1);
		near(where.right, 0.6);
		near(where.top, 0.2);
		near(where.bottom, 0.8);
	}
	await page2.screenshot({ path: path.join(out, 'drawing.png') });

	// Scrolling carries the ink with its message, and a reload brings it back from the server.
	await page2.bringToFront();
	await page2.setViewportSize({ width: 860, height: 300 });
	await page2.locator('#list').evaluate((list) => (list.scrollTop = 60));
	await page2.waitForTimeout(200);
	near((await inkOverMessage(page2)).top, 0.2);
	await page2.reload();
	await ink2.waitFor();
	near((await inkOverMessage(page2)).left, 0.1);

	// Only someone holding the access token gets into the room.
	const closeCode = await new Promise((resolve) => {
		const intruder = new WebSocket(`ws://127.0.0.1:${WORKER_PORT}/live`);
		intruder.onopen = () => {
			intruder.send(JSON.stringify({ t: 'clear' }));
			intruder.send(JSON.stringify({ t: 'hello', token: 'wrong', name: 'Mallory' }));
		};
		intruder.onclose = (event) => resolve(event.code);
	});
	assert.equal(closeCode, 1008);
	await page2.waitForTimeout(300);
	assert.equal(await ink2.count(), 1, "an outsider's clear is ignored");

	// Undo on one side removes it on the other.
	await page.bringToFront();
	await overlay.getByRole('button', { name: 'Undo' }).click();
	await ink.waitFor({ state: 'detached' });
	await page2.bringToFront();
	await ink2.waitFor({ state: 'detached' });

	await page.bringToFront();
	await overlay.getByRole('button', { name: 'Done' }).click();

	// 8. Clicking a badge in Slack opens that person; stopping removes the badges,
	//    for the other person too, without waiting for their next poll.
	await badges.first().click();
	await overlay.locator('h2', { hasText: 'Dana Reyes' }).waitFor();
	await overlay.getByRole('button', { name: 'Stop tracking' }).click();
	await overlay.getByText('Nobody is tracked yet').waitFor();
	assert.equal(await badges.count(), 0);
	await page2
		.locator('[data-score-overlay-badge]')
		.first()
		.waitFor({ state: 'detached', timeout: 3000 });

	console.log('ok: collection, scoring, live overlay, shared drawing and untracking all behave');
} finally {
	await context?.close();
	process.kill(-wranglerDev.pid);
	outside.close();
	rmSync(profile, { recursive: true, force: true });
	rmSync(state, { recursive: true, force: true });
}
