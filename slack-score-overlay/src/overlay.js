// The UI drawn on top of Slack. It lives in a shadow root so Slack's styles and ours
// cannot touch each other, and it builds every node with textContent so message text
// from Slack or the API is never parsed as HTML.

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.root {
	position: fixed; inset: 0; pointer-events: none;
	font: 13px/1.45 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
	color: #e8e6e3;
}
button { font: inherit; color: inherit; cursor: pointer; }
button:focus-visible { outline: 2px solid #7cc4ff; outline-offset: 2px; }

.launcher {
	pointer-events: auto; position: absolute; right: 18px; bottom: 96px;
	width: 40px; height: 40px; border-radius: 50%; border: 1px solid #3a3d42;
	background: #1a1d21; display: grid; place-items: center;
	box-shadow: 0 4px 14px rgba(0,0,0,.35); transition: transform .12s ease;
}
.launcher:hover { transform: scale(1.06); }
.launcher svg { width: 20px; height: 20px; }

.hint {
	pointer-events: auto; position: absolute; top: 14px; left: 50%; transform: translateX(-50%);
	display: flex; align-items: center; gap: 12px; padding: 8px 10px 8px 14px;
	background: #1a1d21; border: 1px solid #3a3d42; border-radius: 999px;
	box-shadow: 0 6px 20px rgba(0,0,0,.4); white-space: nowrap;
}
.hint button { border: 0; background: #2c2f34; border-radius: 999px; padding: 3px 10px; }
.hint button:hover { background: #3a3d42; }
.hint .warn { color: #ffb86b; }

.highlight {
	position: absolute; border: 2px solid #7cc4ff; border-radius: 6px;
	background: rgba(124,196,255,.10); transition: all .06s linear;
}
.highlight span {
	position: absolute; top: -22px; left: -2px; padding: 1px 8px; border-radius: 4px 4px 0 0;
	background: #7cc4ff; color: #0b1a26; font-weight: 600; white-space: nowrap;
}

.panel {
	pointer-events: auto; position: absolute; right: 18px; bottom: 18px; width: 340px;
	max-height: calc(100vh - 36px); overflow: auto;
	background: #1a1d21; border: 1px solid #3a3d42; border-radius: 12px;
	box-shadow: 0 12px 36px rgba(0,0,0,.5); padding: 16px;
}
.head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.head h2 { margin: 0; font-size: 15px; font-weight: 700; color: #fff; }
.head p { margin: 2px 0 0; color: #a3a7ad; }
.close { border: 0; background: none; color: #a3a7ad; font-size: 18px; line-height: 1; padding: 2px 4px; }
.close:hover { color: #fff; }

.body { margin-top: 14px; }
.body p { margin: 0 0 10px; }
.muted { color: #a3a7ad; }
.actions { display: flex; gap: 8px; margin-top: 14px; }
.btn { border: 1px solid #3a3d42; background: #2c2f34; border-radius: 8px; padding: 6px 12px; }
.btn:hover { background: #3a3d42; }
.btn.primary { background: #1d6fb8; border-color: #1d6fb8; color: #fff; font-weight: 600; }
.btn.primary:hover { background: #2380d1; }

.spinner {
	width: 18px; height: 18px; border-radius: 50%; border: 2px solid #3a3d42;
	border-top-color: #7cc4ff; animation: spin .8s linear infinite; flex: none;
}
.loading { display: flex; align-items: center; gap: 10px; }
@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spinner { animation-duration: 2.4s; } }

.score { display: flex; align-items: center; gap: 14px; }
.ring { position: relative; width: 84px; height: 84px; flex: none; }
.ring svg { width: 100%; height: 100%; transform: rotate(-90deg); }
.ring circle { fill: none; stroke-width: 8; }
.ring .track { stroke: #2c2f34; }
.ring .value { stroke-linecap: round; }
.ring strong {
	position: absolute; inset: 0; display: grid; place-items: center;
	font-size: 26px; font-weight: 700; color: #fff; font-variant-numeric: tabular-nums;
}
.dims { margin: 16px 0 0; padding: 0; list-style: none; display: grid; gap: 10px; }
.dim-top { display: flex; justify-content: space-between; font-weight: 600; color: #fff; }
.dim-top span:last-child { font-variant-numeric: tabular-nums; color: #a3a7ad; font-weight: 400; }
.bar { height: 4px; border-radius: 2px; background: #2c2f34; margin: 4px 0; overflow: hidden; }
.bar i { display: block; height: 100%; border-radius: 2px; background: #7cc4ff; }
.dim-why { color: #a3a7ad; }

.quote { margin: 14px 0 0; }
.quote h3 { margin: 0 0 4px; font-size: 11px; letter-spacing: .04em; text-transform: uppercase; color: #a3a7ad; }
.quote blockquote {
	margin: 0; padding: 6px 10px; border-left: 3px solid #3a3d42; background: #22252a; border-radius: 0 6px 6px 0;
	display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere;
}
.foot { margin-top: 14px; padding-top: 10px; border-top: 1px solid #2c2f34; color: #8b9096; font-size: 12px; }
`;

const SVG_NS = 'http://www.w3.org/2000/svg';

function h(tag, attrs, ...children) {
	const el = document.createElement(tag);
	for (const [key, value] of Object.entries(attrs ?? {})) {
		if (key === 'class') el.className = value;
		else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
		else el.setAttribute(key, value);
	}
	for (const child of children.flat()) {
		if (child == null || child === false) continue;
		el.append(child instanceof Node ? child : document.createTextNode(String(child)));
	}
	return el;
}

function svg(tag, attrs, ...children) {
	const el = document.createElementNS(SVG_NS, tag);
	for (const [key, value] of Object.entries(attrs ?? {})) el.setAttribute(key, value);
	el.append(...children);
	return el;
}

const scoreColor = (score) => (score >= 75 ? '#4cc38a' : score >= 50 ? '#f2c14e' : '#f0736a');
const plural = (n, word, many = word.endsWith('y') ? word.slice(0, -1) + 'ies' : word + 's') =>
	`${n} ${n === 1 ? word : many}`;

function ring(score) {
	const r = 34;
	const circumference = 2 * Math.PI * r;
	return h(
		'div',
		{ class: 'ring', role: 'img', 'aria-label': `Score ${score} out of 100` },
		svg(
			'svg',
			{ viewBox: '0 0 84 84' },
			svg('circle', { class: 'track', cx: 42, cy: 42, r }),
			svg('circle', {
				class: 'value',
				cx: 42,
				cy: 42,
				r,
				stroke: scoreColor(score),
				'stroke-dasharray': `${(score / 100) * circumference} ${circumference}`
			})
		),
		h('strong', null, score)
	);
}

/**
 * @param {{onPick: () => void, onCancelPick: () => void, onScore: () => void,
 *   onClose: () => void, onOpenSettings: () => void}} handlers
 */
export function createOverlay(handlers) {
	const host = document.createElement('div');
	host.id = 'slack-score-overlay';
	const shadow = host.attachShadow({ mode: 'open' });
	const root = h('div', { class: 'root' });
	shadow.append(h('style', null, CSS), root);
	document.documentElement.append(host);

	const launcher = h(
		'button',
		{
			class: 'launcher',
			title: "Score someone's replies",
			'aria-label': "Score someone's replies",
			onclick: handlers.onPick
		},
		svg(
			'svg',
			{ viewBox: '0 0 24 24', fill: 'none', stroke: '#7cc4ff', 'stroke-width': 2 },
			svg('circle', {
				cx: 12,
				cy: 12,
				r: 9,
				'stroke-dasharray': '42 57',
				'stroke-linecap': 'round'
			}),
			svg('path', {
				d: 'M8.5 12.5l2.5 2.5 4.5-5.5',
				'stroke-linecap': 'round',
				'stroke-linejoin': 'round'
			})
		)
	);
	const hintText = h('span', null);
	const hint = h(
		'div',
		{ class: 'hint', role: 'status' },
		hintText,
		h('button', { onclick: handlers.onCancelPick }, 'Esc')
	);
	const highlightLabel = h('span', null);
	const highlight = h('div', { class: 'highlight' }, highlightLabel);
	const panel = h('div', { class: 'panel', role: 'dialog', 'aria-label': 'Reply score' });
	root.append(launcher);

	const show = (el, visible) => (visible ? root.append(el) : el.remove());

	function renderPanel(title, subtitle, ...body) {
		panel.replaceChildren(
			h(
				'div',
				{ class: 'head' },
				h('div', null, h('h2', null, title), subtitle && h('p', null, subtitle)),
				h('button', { class: 'close', 'aria-label': 'Close', onclick: handlers.onClose }, '×')
			),
			h('div', { class: 'body' }, body)
		);
		show(panel, true);
		show(launcher, false);
	}

	const sampleLine = (t) =>
		`${plural(t.targetCount, 'message')} from ${t.target.name}, out of ${t.messages.length} on screen in ${t.channel}`;

	return {
		host,

		setPicking(active) {
			hintText.className = '';
			hintText.textContent = 'Click a message from the person you want to score';
			show(hint, active);
			if (active) {
				show(panel, false);
				show(launcher, false);
			} else {
				show(highlight, false);
				if (!panel.isConnected) show(launcher, true);
			}
		},

		pickWarning(text) {
			hintText.className = 'warn';
			hintText.textContent = text;
		},

		highlight(rect, name) {
			if (!rect) return show(highlight, false);
			Object.assign(highlight.style, {
				left: `${rect.left}px`,
				top: `${rect.top}px`,
				width: `${rect.width}px`,
				height: `${rect.height}px`
			});
			highlightLabel.textContent = name ?? 'Unknown sender';
			show(highlight, true);
		},

		showConfirm(t) {
			renderPanel(
				t.target.name,
				'Helpfulness of replies',
				h('p', null, `Ready to score ${sampleLine(t)}.`),
				h(
					'p',
					{ class: 'muted' },
					'The text of those messages will be sent to the Claude API using your key.',
					t.truncated && ' Only the most recent messages are included.'
				),
				h(
					'div',
					{ class: 'actions' },
					h('button', { class: 'btn primary', onclick: handlers.onScore }, 'Score replies'),
					h('button', { class: 'btn', onclick: handlers.onPick }, 'Pick someone else')
				)
			);
			panel.querySelector('.primary').focus();
		},

		showLoading(t) {
			renderPanel(
				t.target.name,
				'Helpfulness of replies',
				h(
					'div',
					{ class: 'loading', role: 'status' },
					h('div', { class: 'spinner' }),
					h('span', null, `Reading ${plural(t.messages.length, 'message')}…`)
				)
			);
		},

		showResult(t, result) {
			const footer = h(
				'div',
				{ class: 'foot' },
				`Claude's read of ${plural(result.responsesScored, 'reply')} visible in ${t.channel}. One window of one conversation, not a measure of the person.`
			);
			const actions = h(
				'div',
				{ class: 'actions' },
				h('button', { class: 'btn', onclick: handlers.onScore }, 'Score again'),
				h('button', { class: 'btn', onclick: handlers.onPick }, 'Pick someone else')
			);

			if (!result.enoughEvidence) {
				return renderPanel(
					t.target.name,
					'Not enough to score',
					h('p', null, result.summary || 'There were too few replies on screen to judge.'),
					h(
						'p',
						{ class: 'muted' },
						'Scroll to a stretch of conversation where they answer people, or open one of their threads, then try again.'
					),
					actions
				);
			}

			const quote = (title, text) =>
				text && h('div', { class: 'quote' }, h('h3', null, title), h('blockquote', null, text));

			renderPanel(
				t.target.name,
				'Helpfulness of replies',
				h('div', { class: 'score' }, ring(result.overall), h('p', null, result.summary)),
				h(
					'ul',
					{ class: 'dims' },
					result.dimensions.map((d) =>
						h(
							'li',
							null,
							h(
								'div',
								{ class: 'dim-top' },
								h('span', null, d.label),
								h('span', null, `${d.score}/10`)
							),
							h('div', { class: 'bar' }, h('i', { style: `width:${d.score * 10}%` })),
							h('div', { class: 'dim-why' }, d.why)
						)
					)
				),
				quote('Most helpful reply', result.strongest),
				result.weakest !== result.strongest && quote('Least helpful reply', result.weakest),
				actions,
				footer
			);
		},

		showError(t, response) {
			const needsKey = response.code === 'no_key' || response.code === 'bad_key';
			renderPanel(
				t?.target.name ?? 'Reply score',
				needsKey ? 'API key needed' : 'Could not score',
				h('p', null, response.error),
				h(
					'div',
					{ class: 'actions' },
					needsKey
						? h(
								'button',
								{ class: 'btn primary', onclick: handlers.onOpenSettings },
								'Open settings'
							)
						: h('button', { class: 'btn primary', onclick: handlers.onScore }, 'Try again'),
					needsKey && t && h('button', { class: 'btn', onclick: handlers.onScore }, 'Try again')
				)
			);
		},

		closePanel() {
			show(panel, false);
			show(launcher, true);
		}
	};
}
