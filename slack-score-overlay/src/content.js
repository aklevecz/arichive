import { createOverlay } from './overlay.js';
import { collectTranscript, messageFromNode, senderOf } from './slack-dom.js';

let picking = false;
let transcript = null;
let hovered = null;
let requestId = 0;

const ui = createOverlay({
	onPick: startPicking,
	onCancelPick: stopPicking,
	onScore: score,
	onClose() {
		requestId++; // drop any reply still in flight
		transcript = null;
		ui.closePanel();
	},
	onOpenSettings() {
		chrome.runtime.sendMessage({ type: 'open-options' });
	}
});

const insideOverlay = (event) => event.composedPath().includes(ui.host);

function startPicking() {
	requestId++;
	picking = true;
	hovered = null;
	ui.setPicking(true);
}

function stopPicking() {
	picking = false;
	hovered = null;
	ui.setPicking(false);
}

async function score() {
	if (!transcript) return;
	const current = transcript;
	const id = ++requestId;
	ui.showLoading(current);

	let response;
	try {
		response = await chrome.runtime.sendMessage({ type: 'score', transcript: current });
	} catch {
		// Thrown when the extension was reloaded or updated underneath this tab.
		response = null;
	}
	if (id !== requestId) return;

	if (!response) {
		ui.showError(current, {
			code: 'disconnected',
			error: 'Lost contact with the extension. Reload this Slack tab and try again.'
		});
	} else if (response.ok) {
		ui.showResult(current, response.result);
	} else {
		ui.showError(current, response);
	}
}

// While picking, Slack must not react to the click (it would open a profile or a thread),
// so the events are intercepted in the capture phase before Slack's handlers see them.
function swallow(event) {
	if (!picking || insideOverlay(event)) return false;
	event.preventDefault();
	event.stopImmediatePropagation();
	return true;
}

for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
	window.addEventListener(type, swallow, true);
}

window.addEventListener(
	'click',
	(event) => {
		if (!swallow(event)) return;
		const messageEl = messageFromNode(event.target);
		if (!messageEl) return;
		const picked = collectTranscript(messageEl);
		if (!picked) {
			ui.pickWarning("Can't tell who wrote that one. Click a message that shows their name.");
			return;
		}
		transcript = picked;
		stopPicking();
		ui.showConfirm(picked);
	},
	true
);

window.addEventListener(
	'mousemove',
	(event) => {
		if (!picking || insideOverlay(event)) return;
		const messageEl = messageFromNode(event.target);
		if (messageEl === hovered) return;
		hovered = messageEl;
		ui.highlight(messageEl?.getBoundingClientRect(), messageEl && senderOf(messageEl)?.name);
	},
	true
);

window.addEventListener(
	'keydown',
	(event) => {
		if (picking && event.key === 'Escape') {
			event.preventDefault();
			event.stopImmediatePropagation();
			stopPicking();
		}
	},
	true
);

// The highlight is positioned from a snapshot, so drop it when the page moves under it.
window.addEventListener(
	'scroll',
	() => {
		if (picking && hovered) {
			hovered = null;
			ui.highlight(null);
		}
	},
	true
);

chrome.runtime.onMessage.addListener((msg) => {
	if (msg?.type === 'start-pick') startPicking();
});
