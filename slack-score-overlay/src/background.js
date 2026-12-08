import Anthropic from '@anthropic-ai/sdk';
import { betaJSONSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/beta/json-schema';
import {
	MODEL,
	SYSTEM_PROMPT,
	RESULT_SCHEMA,
	buildUserMessage,
	normalizeResult
} from './rubric.js';

async function scoreTranscript(transcript) {
	const { apiKey } = await chrome.storage.local.get('apiKey');
	if (!apiKey) {
		return { ok: false, code: 'no_key', error: 'Add your Anthropic API key to start scoring.' };
	}

	// The key is the user's own, kept in this extension's local storage and sent only to
	// api.anthropic.com. The flag adds the header the API requires for requests that carry
	// a browser Origin, which extension service workers do.
	const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });

	try {
		// Streamed so response headers arrive at once: Chrome stops a service worker whose
		// fetch has not answered within 30 seconds.
		const message = await client.beta.messages
			.stream({
				model: MODEL,
				max_tokens: 32000,
				// If a safety classifier declines the request, the API retries it on the
				// fallback model Anthropic recommends instead of returning the refusal.
				betas: ['server-side-fallback-2026-07-01'],
				fallbacks: 'default',
				system: SYSTEM_PROMPT,
				output_config: { effort: 'medium', format: betaJSONSchemaOutputFormat(RESULT_SCHEMA) },
				messages: [{ role: 'user', content: buildUserMessage(transcript) }]
			})
			.finalMessage();

		if (message.stop_reason === 'refusal') {
			return { ok: false, code: 'refusal', error: 'Claude declined to assess this conversation.' };
		}
		if (message.stop_reason === 'max_tokens' || !message.parsed_output) {
			return {
				ok: false,
				code: 'incomplete',
				error: 'Claude did not finish the assessment. Try again with fewer messages in view.'
			};
		}
		return { ok: true, result: normalizeResult(message.parsed_output, transcript) };
	} catch (error) {
		if (error instanceof Anthropic.AuthenticationError) {
			return {
				ok: false,
				code: 'bad_key',
				error: 'The API key was rejected. Check it in settings.'
			};
		}
		if (error instanceof Anthropic.PermissionDeniedError) {
			return {
				ok: false,
				code: 'forbidden',
				error: `This API key cannot use ${MODEL}. Check the key's workspace and permissions.`
			};
		}
		if (error instanceof Anthropic.RateLimitError) {
			return {
				ok: false,
				code: 'rate_limit',
				error: 'Rate limited by the API. Try again shortly.'
			};
		}
		if (error instanceof Anthropic.APIConnectionError) {
			return { ok: false, code: 'network', error: 'Could not reach the Claude API.' };
		}
		if (error instanceof Anthropic.APIError) {
			return {
				ok: false,
				code: 'api',
				error: `Claude API error ${error.status}: ${error.message}`
			};
		}
		return { ok: false, code: 'unknown', error: String(error?.message ?? error) };
	}
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
	if (msg?.type === 'score') {
		scoreTranscript(msg.transcript).then(sendResponse);
		return true; // keep the channel open for the async reply
	}
	if (msg?.type === 'open-options') {
		chrome.runtime.openOptionsPage();
	}
	return false;
});

// Toolbar button: start picking in the current Slack tab, or open settings anywhere else.
chrome.action.onClicked.addListener(async (tab) => {
	try {
		await chrome.tabs.sendMessage(tab.id, { type: 'start-pick' });
	} catch {
		chrome.runtime.openOptionsPage();
	}
});
