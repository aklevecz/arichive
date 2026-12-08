import { createDrawing } from './draw.js';
import { createOverlay, scoreColor, shownScore } from './overlay.js';
import { messageFromNode, readSender, senderElements, senderOf } from './slack-dom.js';

const POLL_MS = 10_000;
const BADGE = 'data-score-overlay-badge';

/** @type {Array<any>} everyone tracked, as last reported by the score server */
let people = [];
let connected = false;
let lastError = null;

// What the panel is showing: nothing, the board, one tracked person, or someone just
// picked who is not tracked yet.
let view = { name: 'closed' };
let picking = false;
let hovered = null;

const ui = createOverlay({
	onOpen() {
		view = { name: 'board' };
		refresh();
	},
	onClose() {
		view = { name: 'closed' };
		ui.closePanel();
	},
	onBack() {
		view = { name: 'board' };
		render();
	},
	onSelect(userId) {
		view = { name: 'person', userId };
		render();
	},
	onPick: startPicking,
	onCancelPick: stopPicking,
	async onTrack() {
		if (view.name !== 'candidate') return;
		const { sender } = view;
		const response = await send({ type: 'track', userId: sender.id, name: sender.name });
		if (response.ok) view = { name: 'person', userId: sender.id };
		apply(response);
	},
	async onUntrack(userId) {
		const response = await send({ type: 'untrack', userId });
		if (response.ok) view = { name: 'board' };
		apply(response);
	},
	onOpenSettings() {
		chrome.runtime.sendMessage({ type: 'open-options' });
	}
});

async function send(message) {
	try {
		return (
			(await chrome.runtime.sendMessage(message)) ?? {
				ok: false,
				code: 'disconnected',
				error: 'Lost contact with the extension. Reload this Slack tab.'
			}
		);
	} catch {
		// Thrown when the extension was reloaded or updated underneath this tab.
		return {
			ok: false,
			code: 'disconnected',
			error: 'Lost contact with the extension. Reload this Slack tab.'
		};
	}
}

function apply(response) {
	connected = response.ok;
	lastError = response.ok ? null : response;
	if (response.ok) people = response.people;
	render();
	decorate();
}

async function refresh() {
	apply(await send({ type: 'scores' }));
}

const findPerson = (sender) =>
	people.find((p) => (sender.id ? p.userId === sender.id : p.name === sender.name));

function render() {
	if (view.name === 'closed' || picking) return;
	// A failed poll keeps the last known scores on screen; only an empty board or a
	// failed action is worth interrupting for.
	if (lastError && (!people.length || lastError.code !== 'network')) return ui.showError(lastError);
	if (view.name === 'candidate') return ui.showCandidate(view.sender);
	if (view.name === 'person') {
		const person = people.find((p) => p.userId === view.userId);
		if (person) return ui.showPerson(person);
		view = { name: 'board' };
	}
	ui.showBoard(people, connected);
}

// --- Badges next to names in Slack ----------------------------------------------------

function styleBadge(badge, person) {
	const score = shownScore(person);
	const text = score == null ? '…' : String(score);
	const title =
		score == null
			? `${person.name}: no reply score yet`
			: `${person.name}: reply score ${score} of 100`;
	if (badge.textContent !== text) badge.textContent = text;
	if (badge.title !== title) badge.title = title;
	const background = score == null ? '#8b9096' : scoreColor(score);
	if (badge.dataset.color !== background) {
		badge.dataset.color = background;
		badge.style.background = background;
	}
}

function makeBadge(userId) {
	const badge = document.createElement('span');
	badge.setAttribute(BADGE, userId);
	badge.setAttribute('role', 'button');
	badge.style.cssText =
		'display:inline-block;margin:0 2px 0 6px;padding:0 6px;border-radius:9px;cursor:pointer;' +
		'font:700 11px/16px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;' +
		'color:#0b1a26;vertical-align:middle;font-variant-numeric:tabular-nums;user-select:none';
	// Slack listens for clicks higher up; stop the event here so it only opens our panel.
	badge.addEventListener('click', (event) => {
		event.preventDefault();
		event.stopPropagation();
		view = { name: 'person', userId };
		render();
	});
	return badge;
}

/** Puts a score badge after every tracked person's name, and removes stale ones. */
function decorate() {
	const wanted = new Set();
	for (const el of senderElements()) {
		const sender = readSender(el);
		const person = sender && findPerson(sender);
		if (!person) continue;
		let badge = el.nextElementSibling;
		if (!badge?.hasAttribute(BADGE) || badge.getAttribute(BADGE) !== person.userId) {
			badge = makeBadge(person.userId);
			el.after(badge);
		}
		styleBadge(badge, person);
		wanted.add(badge);
	}
	for (const badge of document.querySelectorAll(`[${BADGE}]`)) {
		if (!wanted.has(badge)) badge.remove();
	}
}

// Slack re-renders its message list constantly, so badges are re-applied whenever the
// page changes. `decorate` writes nothing when everything is already in place, which is
// what stops this from feeding itself.
let decorateQueued = false;
new MutationObserver(() => {
	if (decorateQueued || !people.length) return;
	decorateQueued = true;
	requestAnimationFrame(() => {
		decorateQueued = false;
		decorate();
	});
}).observe(document.body, { childList: true, subtree: true });

// --- Picking someone to track ----------------------------------------------------------

const insideOverlay = (event) => event.composedPath().includes(ui.host);

function startPicking() {
	drawing.stop();
	picking = true;
	hovered = null;
	ui.setPicking(true);
}

function stopPicking() {
	picking = false;
	hovered = null;
	ui.setPicking(false);
	render();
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
		const sender = senderOf(messageEl);
		if (!sender) {
			return ui.pickWarning(
				"Can't tell who wrote that one. Click a message that shows their name."
			);
		}
		const person = findPerson(sender);
		if (!person && !sender.id) {
			return ui.pickWarning("Slack isn't showing a member ID for that message. Try another.");
		}
		view = person ? { name: 'person', userId: person.userId } : { name: 'candidate', sender };
		stopPicking();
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

// --- The shared room: drawing, and word that scores changed -----------------------------

let livePort = null;

const drawing = createDrawing({
	host: ui.host,
	root: ui.root,
	dock: ui.dock,
	send(message) {
		try {
			livePort?.postMessage(message);
		} catch {
			// The port closed under us; the disconnect handler reconnects.
		}
	}
});

function connectLive() {
	try {
		livePort = chrome.runtime.connect({ name: 'live' });
	} catch {
		return; // the extension was reloaded; this tab needs a reload too
	}
	livePort.onMessage.addListener((message) => {
		if (message.t === 'scores') refresh();
		else if (message.t === 'offline') drawing.setOnline(false);
		else drawing.receive(message);
	});
	// Chrome may suspend the extension's worker; reconnecting wakes it.
	livePort.onDisconnect.addListener(() => {
		livePort = null;
		drawing.setOnline(false);
		setTimeout(connectLive, 2000);
	});
}
connectLive();

// --- Staying current --------------------------------------------------------------------

chrome.runtime.onMessage.addListener((msg) => {
	if (msg?.type === 'open-panel') {
		view = { name: 'board' };
		refresh();
	}
});

setInterval(() => {
	if (document.visibilityState === 'visible') refresh();
}, POLL_MS);
document.addEventListener('visibilitychange', () => {
	if (document.visibilityState === 'visible') refresh();
});
refresh();
