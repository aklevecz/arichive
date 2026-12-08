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

// The live connection to the shared room, one WebSocket per Slack tab, relayed over a port.
// It lives here for the same reason as the fetches: the token stays out of Slack's page.
const KEEP_ALIVE_MS = 20_000; // also keeps Chrome from suspending this worker mid-session

chrome.runtime.onConnect.addListener((port) => {
	if (port.name !== 'live') return;
	let socket = null;
	let gone = false;
	let retryMs = 1000;
	let retryTimer = null;

	const tell = (message) => {
		try {
			port.postMessage(message);
		} catch {
			// The tab went away between the socket event and now.
		}
	};

	async function open() {
		clearTimeout(retryTimer);
		const { serverUrl, accessToken, displayName } = await chrome.storage.local.get([
			'serverUrl',
			'accessToken',
			'displayName'
		]);
		if (gone || !serverUrl || !accessToken) return;

		const ws = new WebSocket(serverUrl.replace(/^http/, 'ws').replace(/\/+$/, '') + '/live');
		socket = ws;
		ws.onopen = () => {
			ws.send(JSON.stringify({ t: 'hello', token: accessToken, name: displayName || 'Someone' }));
		};
		ws.onmessage = (event) => {
			if (event.data === 'pong') return;
			retryMs = 1000;
			tell(JSON.parse(event.data));
		};
		ws.onclose = () => {
			if (socket !== ws) return; // replaced by a newer connection
			socket = null;
			tell({ t: 'offline' });
			if (!gone) retryTimer = setTimeout(open, retryMs);
			retryMs = Math.min(retryMs * 2, 15_000);
		};
	}

	const keepAlive = setInterval(() => {
		if (socket?.readyState === WebSocket.OPEN) socket.send('ping');
	}, KEEP_ALIVE_MS);

	// New settings mean a new connection.
	const onSettings = () => {
		const old = socket;
		socket = null;
		old?.close();
		tell({ t: 'offline' });
		open();
	};
	chrome.storage.onChanged.addListener(onSettings);

	port.onMessage.addListener((message) => {
		if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
	});
	port.onDisconnect.addListener(() => {
		gone = true;
		clearInterval(keepAlive);
		clearTimeout(retryTimer);
		chrome.storage.onChanged.removeListener(onSettings);
		socket?.close();
	});

	open();
});

// Toolbar button: open the score panel in the current Slack tab, or settings anywhere else.
chrome.action.onClicked.addListener(async (tab) => {
	try {
		await chrome.tabs.sendMessage(tab.id, { type: 'open-panel' });
	} catch {
		chrome.runtime.openOptionsPage();
	}
});
