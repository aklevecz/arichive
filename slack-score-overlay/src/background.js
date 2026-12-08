// The extension's only network access: the score server set up in the options page.
// Calls go through here so the access token never enters Slack's page.

async function api(method, path, body) {
	const { serverUrl, accessToken } = await chrome.storage.local.get(['serverUrl', 'accessToken']);
	if (!serverUrl || !accessToken) {
		return {
			ok: false,
			code: 'not_configured',
			error: 'Add the score server address and access token in settings.'
		};
	}
	try {
		const response = await fetch(serverUrl.replace(/\/+$/, '') + path, {
			method,
			headers: {
				authorization: `Bearer ${accessToken}`,
				...(body && { 'content-type': 'application/json' })
			},
			body: body && JSON.stringify(body)
		});
		if (response.status === 401) {
			return { ok: false, code: 'unauthorized', error: 'The server rejected the access token.' };
		}
		const data = await response.json().catch(() => null);
		if (!response.ok || !data) {
			return {
				ok: false,
				code: 'server',
				error: data?.error ?? `The score server answered ${response.status}.`
			};
		}
		return { ok: true, people: data.people };
	} catch {
		return { ok: false, code: 'network', error: 'Could not reach the score server.' };
	}
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
	switch (msg?.type) {
		case 'scores':
			api('GET', '/api/scores').then(sendResponse);
			return true; // keep the channel open for the async reply
		case 'track':
			api('POST', '/api/tracked', { userId: msg.userId, name: msg.name }).then(sendResponse);
			return true;
		case 'untrack':
			api('DELETE', `/api/tracked/${encodeURIComponent(msg.userId)}`).then(sendResponse);
			return true;
		case 'open-options':
			chrome.runtime.openOptionsPage();
			return false;
		default:
			return false;
	}
});

// Toolbar button: open the score panel in the current Slack tab, or settings anywhere else.
chrome.action.onClicked.addListener(async (tab) => {
	try {
		await chrome.tabs.sendMessage(tab.id, { type: 'open-panel' });
	} catch {
		chrome.runtime.openOptionsPage();
	}
});
