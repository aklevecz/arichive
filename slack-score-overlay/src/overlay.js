// The UI drawn on top of Slack. It lives in a shadow root so Slack's styles and ours
// cannot touch each other, and it builds every node with textContent so names and message
// text are never parsed as HTML.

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

.dock {
	position: absolute; right: 18px; bottom: 96px;
	display: flex; flex-direction: column; gap: 10px;
}
.launcher {
	pointer-events: auto;
	width: 40px; height: 40px; border-radius: 50%; border: 1px solid #3a3d42;
	background: #1a1d21; display: grid; place-items: center;
	box-shadow: 0 4px 14px rgba(0,0,0,.35); transition: transform .12s ease;
}
.launcher:hover { transform: scale(1.06); }
.launcher[aria-pressed='true'] { border-color: #7cc4ff; background: #22303c; }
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
.head { display: flex; align-items: flex-start; gap: 8px; }
.head > div { flex: 1; min-width: 0; }
.head h2 { margin: 0; font-size: 15px; font-weight: 700; color: #fff; overflow-wrap: anywhere; }
.head p { margin: 2px 0 0; color: #a3a7ad; }
.icon { border: 0; background: none; color: #a3a7ad; font-size: 18px; line-height: 1; padding: 2px 4px; }
.icon:hover { color: #fff; }
.live { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: #4cc38a; margin-right: 6px; }
.live.off { background: #f0736a; }

.body { margin-top: 14px; }
.body p { margin: 0 0 10px; }
.muted { color: #a3a7ad; }
.actions { display: flex; gap: 8px; margin-top: 14px; flex-wrap: wrap; }
.btn { border: 1px solid #3a3d42; background: #2c2f34; border-radius: 8px; padding: 6px 12px; }
.btn:hover { background: #3a3d42; }
.btn.primary { background: #1d6fb8; border-color: #1d6fb8; color: #fff; font-weight: 600; }
.btn.primary:hover { background: #2380d1; }
.btn.quiet { border-color: transparent; background: none; color: #a3a7ad; }
.btn.quiet:hover { color: #fff; background: #2c2f34; }

.board { margin: 0; padding: 0; list-style: none; display: grid; gap: 2px; }
.row {
	width: 100%; display: flex; align-items: center; gap: 10px; padding: 7px 8px;
	border: 0; border-radius: 8px; background: none; text-align: left;
}
.row:hover { background: #2c2f34; }
.rank { width: 16px; color: #8b9096; font-variant-numeric: tabular-nums; }
.who { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; color: #fff; }
.chip {
	min-width: 34px; padding: 1px 8px; border-radius: 999px; text-align: center;
	font-weight: 700; color: #0b1a26; font-variant-numeric: tabular-nums;
}
.chip.none { background: #2c2f34; color: #a3a7ad; font-weight: 400; }

.score { display: flex; align-items: center; gap: 14px; }
.ring { position: relative; width: 84px; height: 84px; flex: none; }
.ring svg { width: 100%; height: 100%; transform: rotate(-90deg); }
.ring circle { fill: none; stroke-width: 8; }
.ring .track { stroke: #2c2f34; }
.ring .value { stroke-linecap: round; transition: stroke-dasharray .6s ease, stroke .6s ease; }
.ring strong {
	position: absolute; inset: 0; display: grid; place-items: center;
	font-size: 26px; font-weight: 700; color: #fff; font-variant-numeric: tabular-nums;
}
.trend { margin-top: 14px; }
.trend svg { display: block; width: 100%; height: 36px; overflow: visible; }
.trend polyline { fill: none; stroke: #7cc4ff; stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.label { margin: 0 0 4px; font-size: 11px; letter-spacing: .04em; text-transform: uppercase; color: #a3a7ad; font-weight: 400; }
.dims { margin: 16px 0 0; padding: 0; list-style: none; display: grid; gap: 10px; }
.dim-top { display: flex; justify-content: space-between; font-weight: 600; color: #fff; }
.dim-top span:last-child { font-variant-numeric: tabular-nums; color: #a3a7ad; font-weight: 400; }
.bar { height: 4px; border-radius: 2px; background: #2c2f34; margin: 4px 0; overflow: hidden; }
.bar i { display: block; height: 100%; border-radius: 2px; background: #7cc4ff; }
.dim-why { color: #a3a7ad; }

.quote { margin: 14px 0 0; }
.quote blockquote {
	margin: 0; padding: 6px 10px; border-left: 3px solid #3a3d42; background: #22252a; border-radius: 0 6px 6px 0;
	display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere;
}
.ink { position: absolute; inset: 0; width: 100%; height: 100%; }
.ink path { fill: none; stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; opacity: .9; }
.capture { position: absolute; inset: 0; pointer-events: auto; cursor: crosshair; touch-action: none; }
.tools {
	pointer-events: auto; position: absolute; top: 14px; left: 50%; transform: translateX(-50%);
	display: flex; align-items: center; gap: 8px; padding: 6px 8px 6px 12px;
	background: #1a1d21; border: 1px solid #3a3d42; border-radius: 999px;
	box-shadow: 0 6px 20px rgba(0,0,0,.4); white-space: nowrap;
}
.tools button { border: 0; background: #2c2f34; border-radius: 999px; padding: 3px 10px; }
.tools button:hover { background: #3a3d42; }
.tools .swatch { width: 20px; height: 20px; padding: 0; border: 2px solid transparent; }
.tools .swatch[aria-pressed='true'] { border-color: #fff; }
.tools .sep { width: 1px; height: 18px; background: #3a3d42; }
.tools .here { color: #a3a7ad; }
.tools .warn { color: #ffb86b; }
.foot { margin-top: 14px; padding-top: 10px; border-top: 1px solid #2c2f34; color: #8b9096; font-size: 12px; }
`;

const SVG_NS = 'http://www.w3.org/2000/svg';

export function h(tag, attrs, ...children) {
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

export function svg(tag, attrs, ...children) {
	const el = document.createElementNS(SVG_NS, tag);
	for (const [key, value] of Object.entries(attrs ?? {})) el.setAttribute(key, value);
	el.append(...children);
	return el;
}

export const scoreColor = (score) =>
	score >= 75 ? '#4cc38a' : score >= 50 ? '#f2c14e' : '#f0736a';

/** The number to show for a person, or null while there is nothing to show yet. */
export const shownScore = (person) => (person.score?.enoughEvidence ? person.score.overall : null);

const plural = (n, word, many = word + 's') => `${n} ${n === 1 ? word : many}`;

function ago(timestamp) {
	const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
	if (seconds < 45) return 'just now';
	if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
	if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`;
	return `${Math.round(seconds / 86400)} d ago`;
}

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

function trend(history) {
	if (history.length < 2) return null;
	// Scaled to the range the scores actually cover, so small movements are visible.
	const values = history.map((p) => p.overall);
	const low = Math.max(0, Math.min(...values) - 5);
	const high = Math.min(100, Math.max(...values) + 5);
	const points = values
		.map((v, i) => `${(i / (values.length - 1)) * 100},${34 - ((v - low) / (high - low)) * 32}`)
		.join(' ');
	const first = history[0].overall;
	const last = history.at(-1).overall;
	return h(
		'div',
		{ class: 'trend' },
		h('h3', { class: 'label' }, `Last ${history.length} scores`),
		svg(
			'svg',
			{
				viewBox: '0 0 100 36',
				preserveAspectRatio: 'none',
				role: 'img',
				'aria-label': `Score went from ${first} to ${last} over the last ${history.length} runs`
			},
			svg('polyline', { points })
		)
	);
}

/**
 * @param {{onOpen: () => void, onClose: () => void, onPick: () => void,
 *   onCancelPick: () => void, onSelect: (userId: string) => void, onBack: () => void,
 *   onTrack: () => void, onUntrack: (userId: string) => void,
 *   onOpenSettings: () => void}} handlers
 */
export function createOverlay(handlers) {
	const host = document.createElement('div');
	host.id = 'slack-score-overlay';
	const shadow = host.attachShadow({ mode: 'open' });
	const root = h('div', { class: 'root' });
	// A constructed stylesheet is not subject to Slack's content security policy, which an
	// inline <style> element could be.
	const sheet = new CSSStyleSheet();
	sheet.replaceSync(CSS);
	shadow.adoptedStyleSheets = [sheet];
	shadow.append(root);
	document.documentElement.append(host);

	const launcher = h(
		'button',
		{
			class: 'launcher',
			title: 'Reply scores',
			'aria-label': 'Reply scores',
			onclick: handlers.onOpen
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
	const panel = h('div', { class: 'panel', role: 'dialog', 'aria-label': 'Reply scores' });
	// The round buttons at the lower right; the drawing tool adds its own here.
	const dock = h('div', { class: 'dock' }, launcher);
	root.append(dock);

	const show = (el, visible) => (visible ? root.append(el) : el.remove());

	function renderPanel({ title, subtitle, back }, ...body) {
		const scroll = panel.scrollTop;
		panel.replaceChildren(
			h(
				'div',
				{ class: 'head' },
				back &&
					h(
						'button',
						{ class: 'icon', 'aria-label': 'Back to everyone', onclick: handlers.onBack },
						'‹'
					),
				h('div', null, h('h2', null, title), subtitle && h('p', null, subtitle)),
				h('button', { class: 'icon', 'aria-label': 'Close', onclick: handlers.onClose }, '×')
			),
			h('div', { class: 'body' }, body)
		);
		show(panel, true);
		show(dock, false);
		panel.scrollTop = scroll;
	}

	return {
		host,
		root,
		dock,

		setPicking(active) {
			hintText.className = '';
			hintText.textContent = 'Click a message from the person you want to track';
			show(hint, active);
			if (active) {
				show(panel, false);
				show(dock, false);
			} else {
				show(highlight, false);
				if (!panel.isConnected) show(dock, true);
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

		/** Everyone being tracked, best score first. */
		showBoard(people, connected) {
			const ranked = [...people].sort(
				(a, b) => (shownScore(b) ?? -1) - (shownScore(a) ?? -1) || a.name.localeCompare(b.name)
			);
			renderPanel(
				{
					title: 'Reply scores',
					subtitle: h(
						'span',
						null,
						h('i', { class: connected ? 'live' : 'live off' }),
						connected
							? `Live · ${plural(people.length, 'person', 'people')} tracked`
							: 'Reconnecting…'
					)
				},
				ranked.length
					? h(
							'ol',
							{ class: 'board' },
							ranked.map((person, i) => {
								const score = shownScore(person);
								return h(
									'li',
									null,
									h(
										'button',
										{ class: 'row', onclick: () => handlers.onSelect(person.userId) },
										h('span', { class: 'rank' }, score == null ? '' : i + 1),
										h('span', { class: 'who' }, person.name),
										score == null
											? h('span', { class: 'chip none' }, person.score ? '–' : '…')
											: h(
													'span',
													{ class: 'chip', style: `background:${scoreColor(score)}` },
													score
												)
									)
								);
							})
						)
					: h(
							'p',
							{ class: 'muted' },
							'Nobody is tracked yet. Track someone and their replies are scored as they post.'
						),
				h(
					'div',
					{ class: 'actions' },
					h('button', { class: 'btn primary', onclick: handlers.onPick }, 'Track someone')
				)
			);
		},

		/** One tracked person in full. */
		showPerson(person) {
			const { score } = person;
			const header = { title: person.name, subtitle: 'Helpfulness of replies', back: true };
			const collected = `${plural(person.messageCount, 'message')} collected`;
			const footer = h(
				'div',
				{ class: 'actions' },
				h(
					'button',
					{ class: 'btn quiet', onclick: () => handlers.onUntrack(person.userId) },
					'Stop tracking'
				)
			);

			if (!score) {
				return renderPanel(
					header,
					h(
						'p',
						null,
						person.messageCount
							? `Scoring now. The first score appears within a minute or two.`
							: `Waiting for ${person.name} to post in a channel the collector is in.`
					),
					h('p', { class: 'muted' }, collected),
					footer
				);
			}
			if (!score.enoughEvidence) {
				return renderPanel(
					header,
					h('p', null, 'Not enough replies to score yet.'),
					h('p', { class: 'muted' }, score.summary),
					h('p', { class: 'muted' }, `${collected} · checked ${ago(score.scoredAt)}`),
					footer
				);
			}

			const quote = (title, text) =>
				text &&
				h(
					'div',
					{ class: 'quote' },
					h('h3', { class: 'label' }, title),
					h('blockquote', null, text)
				);

			renderPanel(
				header,
				h('div', { class: 'score' }, ring(score.overall), h('p', null, score.summary)),
				trend(person.history),
				h(
					'ul',
					{ class: 'dims' },
					score.dimensions.map((d) =>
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
				quote('Most helpful reply', score.strongest),
				score.weakest !== score.strongest && quote('Least helpful reply', score.weakest),
				h(
					'div',
					{ class: 'foot' },
					`Claude's read of ${score.responsesScored} recent ${score.responsesScored === 1 ? 'reply' : 'replies'}, updated ${ago(score.scoredAt)}`,
					person.pending && ' · new messages being scored',
					`. ${collected}.`
				),
				footer
			);
		},

		/** Someone just picked in Slack who is not tracked yet. */
		showCandidate(sender) {
			renderPanel(
				{ title: sender.name, subtitle: 'Not tracked', back: true },
				h(
					'p',
					null,
					`Track ${sender.name}? Their replies will be scored continuously, and the score shown next to their name for everyone using this overlay.`
				),
				h(
					'div',
					{ class: 'actions' },
					h('button', { class: 'btn primary', onclick: handlers.onTrack }, `Track ${sender.name}`),
					h('button', { class: 'btn', onclick: handlers.onPick }, 'Pick someone else')
				)
			);
			panel.querySelector('.primary').focus();
		},

		showError(response) {
			const needsSettings = response.code === 'not_configured' || response.code === 'unauthorized';
			renderPanel(
				{
					title: 'Reply scores',
					subtitle: needsSettings ? 'Setup needed' : 'Something went wrong'
				},
				h('p', null, response.error),
				h(
					'div',
					{ class: 'actions' },
					needsSettings &&
						h(
							'button',
							{ class: 'btn primary', onclick: handlers.onOpenSettings },
							'Open settings'
						),
					h('button', { class: 'btn', onclick: handlers.onOpen }, 'Try again')
				)
			);
		},

		closePanel() {
			show(panel, false);
			show(dock, true);
		}
	};
}
