// Shared drawing on top of Slack. A stroke is attached to the message it starts on and
// stored as fractions of that message's box, so it follows the message as Slack scrolls
// and lands in the same place for someone with a different window size.

import { h, svg } from './overlay.js';
import { messageElements, messageFromNode, messageKey, scrollBoxOf } from './slack-dom.js';

const COLORS = [
	{ name: 'Red', value: '#ff5c5c' },
	{ name: 'Yellow', value: '#ffd23f' },
	{ name: 'Green', value: '#4cc38a' },
	{ name: 'Blue', value: '#7cc4ff' }
];
const SEND_EVERY_MS = 50;
const MIN_STEP_PX = 2;
const round = (n) => Math.round(n * 1e4) / 1e4;

/**
 * @param {{host: Element, root: Element, dock: Element, send: (message: object) => void}} options
 *   `send` delivers a message to the shared room.
 */
export function createDrawing({ host, root, dock, send }) {
	/** @type {Map<string, {id: string, anchor: string, color: string, points: number[][]}>} */
	const strokes = new Map(); // finished, everyone's
	const live = new Map(); // other people's strokes still being drawn
	const mine = []; // ids of strokes drawn here, for undo
	let current = null; // the stroke under this pointer
	let color = COLORS[0].value;
	let active = false;
	let online = false;
	let people = [];

	const ink = svg('svg', { class: 'ink', 'aria-hidden': 'true' });
	const capture = h('div', { class: 'capture' });
	root.prepend(ink);

	// --- Toolbar ------------------------------------------------------------------------

	const penButton = h(
		'button',
		{ class: 'launcher', 'aria-label': 'Draw together', 'aria-pressed': 'false', onclick: toggle },
		svg(
			'svg',
			{ viewBox: '0 0 24 24', fill: 'none', stroke: '#7cc4ff', 'stroke-width': 2 },
			svg('path', {
				d: 'M4 20l1-4L16.5 4.5a2.1 2.1 0 013 3L8 19l-4 1z',
				'stroke-linecap': 'round',
				'stroke-linejoin': 'round'
			})
		)
	);
	dock.prepend(penButton);

	const swatches = COLORS.map((c) =>
		h('button', {
			class: 'swatch',
			style: `background:${c.value}`,
			'aria-label': c.name,
			title: c.name,
			onclick: () => {
				color = c.value;
				syncToolbar();
			}
		})
	);
	const status = h('span', { class: 'here', role: 'status' });
	const tools = h(
		'div',
		{ class: 'tools', role: 'toolbar', 'aria-label': 'Drawing' },
		swatches,
		h('span', { class: 'sep' }),
		h('button', { onclick: undo }, 'Undo'),
		h('button', { onclick: clearAll, title: "Erase everyone's drawings" }, 'Clear all'),
		h('span', { class: 'sep' }),
		status,
		h('button', { onclick: toggle }, 'Done')
	);

	let statusTimer;
	function syncToolbar() {
		swatches.forEach((el, i) => el.setAttribute('aria-pressed', String(COLORS[i].value === color)));
		penButton.setAttribute('aria-pressed', String(active));
		const others = people.length > 1 ? ` (${people.length} here)` : '';
		penButton.title = `Draw together${others}`;
		clearTimeout(statusTimer);
		status.className = online ? 'here' : 'here warn';
		status.textContent = online ? `${people.length} here` : 'Not connected';
		status.title = people.join(', ');
	}

	function flash(text) {
		status.className = 'here warn';
		status.textContent = text;
		clearTimeout(statusTimer);
		statusTimer = setTimeout(syncToolbar, 2500);
	}

	function toggle() {
		active = !active;
		if (active) {
			ink.after(capture);
			root.append(tools);
		} else {
			finish();
			capture.remove();
			tools.remove();
		}
		syncToolbar();
	}

	// --- Rendering ------------------------------------------------------------------------

	let queued = false;
	function schedule() {
		if (queued) return;
		queued = true;
		requestAnimationFrame(render);
	}

	function render() {
		queued = false;
		const byAnchor = new Map();
		const all = [...strokes.values(), ...live.values()];
		if (current) all.push(current);
		for (const stroke of all) {
			if (!byAnchor.has(stroke.anchor)) byAnchor.set(stroke.anchor, []);
			byAnchor.get(stroke.anchor).push(stroke);
		}

		// One nested <svg> per scrolling list, sized to it, so ink is clipped where the
		// messages are and never runs over Slack's header or composer.
		const frames = new Map();
		if (byAnchor.size) {
			for (const el of messageElements()) {
				const here = byAnchor.get(messageKey(el));
				if (!here) continue;
				const rect = el.getBoundingClientRect();
				const box = scrollBoxOf(el);
				let frame = frames.get(box);
				if (!frame) {
					const clip = box?.getBoundingClientRect() ?? {
						left: 0,
						top: 0,
						width: innerWidth,
						height: innerHeight
					};
					frame = {
						clip,
						el: svg('svg', { x: clip.left, y: clip.top, width: clip.width, height: clip.height })
					};
					frames.set(box, frame);
				}
				for (const stroke of here) {
					const d = stroke.points
						.map(([x, y], i) => {
							const px = rect.left - frame.clip.left + x * rect.width;
							const py = rect.top - frame.clip.top + y * rect.height;
							return `${i ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`;
						})
						.join('');
					// A single point gets a zero-length segment, which round caps draw as a dot.
					frame.el.append(
						svg('path', {
							d: stroke.points.length === 1 ? `${d}l0 0.01` : d,
							stroke: stroke.color,
							'data-stroke': stroke.id
						})
					);
				}
			}
		}
		ink.replaceChildren(...[...frames.values()].map((f) => f.el));
	}

	// Ink is positioned from where messages are right now, so anything that moves them
	// means drawing it again.
	window.addEventListener('scroll', schedule, true);
	window.addEventListener('resize', schedule);
	new MutationObserver(() => {
		if (strokes.size || live.size) schedule();
	}).observe(document.body, { childList: true, subtree: true });

	// --- Drawing --------------------------------------------------------------------------

	const underPointer = (event) =>
		document.elementsFromPoint(event.clientX, event.clientY).filter((el) => el !== host);

	function pointFor(event) {
		const rect = current.el.getBoundingClientRect();
		return [
			round((event.clientX - rect.left) / rect.width),
			round((event.clientY - rect.top) / rect.height)
		];
	}

	function sendProgress() {
		current.timer = null;
		const fresh = current.points.slice(current.sent);
		if (!fresh.length) return;
		current.sent = current.points.length;
		send({
			t: 'draw',
			id: current.id,
			anchor: current.anchor,
			color: current.color,
			points: fresh
		});
	}

	function finish() {
		if (!current) return;
		clearTimeout(current.timer);
		const { id, anchor, points } = current;
		const stroke = { id, anchor, color: current.color, points };
		current = null;
		strokes.set(id, stroke);
		mine.push(id);
		send({ t: 'commit', ...stroke });
		schedule();
	}

	capture.addEventListener('pointerdown', (event) => {
		if (event.button !== 0) return;
		if (!online) return flash('Not connected');
		const el = underPointer(event).map(messageFromNode).find(Boolean);
		const anchor = el && messageKey(el);
		if (!anchor) return flash('Start on a message');
		capture.setPointerCapture(event.pointerId);
		current = { id: crypto.randomUUID(), anchor, color, el, points: [], sent: 0, timer: null };
		current.last = [event.clientX, event.clientY];
		current.points.push(pointFor(event));
		schedule();
	});

	capture.addEventListener('pointermove', (event) => {
		if (!current) return;
		const [lastX, lastY] = current.last;
		if (Math.hypot(event.clientX - lastX, event.clientY - lastY) < MIN_STEP_PX) return;
		current.last = [event.clientX, event.clientY];
		current.points.push(pointFor(event));
		current.timer ??= setTimeout(sendProgress, SEND_EVERY_MS);
		schedule();
	});

	capture.addEventListener('pointerup', finish);
	capture.addEventListener('pointercancel', finish);

	// The capture layer sits over Slack, so pass the wheel through to whatever scrolls
	// beneath it.
	capture.addEventListener(
		'wheel',
		(event) => {
			const under = underPointer(event)[0];
			const box = under && scrollBoxOf(under.firstElementChild ?? under);
			if (box) box.scrollTop += event.deltaY;
		},
		{ passive: true }
	);

	function undo() {
		const id = mine.pop();
		if (!id) return flash('Nothing to undo');
		strokes.delete(id);
		send({ t: 'remove', id });
		schedule();
	}

	function clearAll() {
		strokes.clear();
		live.clear();
		mine.length = 0;
		send({ t: 'clear' });
		schedule();
	}

	syncToolbar();

	return {
		/** Leaves drawing mode, for when something else needs the pointer. */
		stop() {
			if (active) toggle();
		},

		setOnline(value) {
			online = value;
			if (!value) {
				people = [];
				live.clear();
				schedule();
			}
			syncToolbar();
		},

		/** Applies a message from the shared room. */
		receive(message) {
			switch (message.t) {
				case 'welcome':
					strokes.clear();
					live.clear();
					for (const stroke of message.strokes) strokes.set(stroke.id, stroke);
					this.setOnline(true);
					break;
				case 'presence':
					people = message.people;
					syncToolbar();
					break;
				case 'draw': {
					const stroke = live.get(message.id) ?? { ...message, points: [] };
					stroke.points.push(...message.points);
					live.set(message.id, stroke);
					break;
				}
				case 'stroke':
					live.delete(message.stroke.id);
					strokes.set(message.stroke.id, message.stroke);
					break;
				case 'remove':
					live.delete(message.id);
					strokes.delete(message.id);
					break;
				case 'clear':
					strokes.clear();
					live.clear();
					mine.length = 0;
					break;
				default:
					return;
			}
			schedule();
		}
	};
}
