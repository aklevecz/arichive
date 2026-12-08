// Everything that knows about Slack's markup. Slack ships no stable DOM API, so if the
// overlay stops finding messages after a Slack update, these selectors are what to fix.

const SEL = {
	message: '[data-qa="message_container"], .c-message_kit__background',
	sender: '[data-qa="message_sender_name"], [data-message-sender], .c-message__sender_button',
	text: '[data-qa="message-text"], .c-message_kit__blocks, .p-rich_text_block',
	attachment: '.c-files_container, [data-qa="message_file"], .c-message_attachment',
	timestamp: '[data-ts]',
	item: '[data-qa="virtual-list-item"], .c-virtual_list__item',
	list: '[data-qa="slack_kit_list"], .c-virtual_list__scroll_container, [role="list"]',
	threadPane: '[data-qa="threads_flexpane"], .p-threads_flexpane, .p-flexpane',
	channelName: '[data-qa="channel_name"], .p-view_header__channel_title'
};

// Slack only keeps the messages near the viewport in the DOM, so this is a ceiling for
// unusual cases rather than something normally reached.
export const MAX_MESSAGES = 200;

/** The outermost message element containing `node`, or null. */
export function messageFromNode(node) {
	if (!(node instanceof Element)) return null;
	let found = node.closest(SEL.message);
	while (found) {
		const outer = found.parentElement?.closest(SEL.message);
		if (!outer) break;
		found = outer;
	}
	return found;
}

function readSender(messageEl) {
	const el = messageEl.querySelector(SEL.sender);
	const name = el?.textContent?.trim();
	if (!name) return null;
	const id = el.getAttribute('data-message-sender') || name;
	return { id, name };
}

function readText(messageEl) {
	const el = messageEl.querySelector(SEL.text);
	const text = (el?.innerText ?? el?.textContent ?? '').replace(/\s*\(edited\)\s*$/, '').trim();
	if (text) return text;
	return messageEl.querySelector(SEL.attachment) ? '[shared a file or attachment]' : '';
}

function readTime(messageEl) {
	const raw =
		messageEl.querySelector(SEL.timestamp)?.getAttribute('data-ts') ||
		messageEl.closest(SEL.item)?.getAttribute('data-item-key');
	const seconds = Number.parseFloat(raw);
	if (!Number.isFinite(seconds) || seconds < 1e9) return '';
	return new Date(seconds * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
}

/**
 * Reads every message in the list `messageEl` belongs to, in order. Slack omits the
 * sender on consecutive messages from one person, so the last seen sender carries
 * forward. Messages above the first visible sender have no known author and are dropped.
 */
function readList(messageEl) {
	const list = messageEl.closest(SEL.list) ?? document;
	const elements = [...list.querySelectorAll(SEL.message)].filter(
		(el) => !el.parentElement?.closest(SEL.message)
	);
	const rows = [];
	let sender = null;
	for (const el of elements) {
		sender = readSender(el) ?? sender;
		if (!sender) continue;
		const text = readText(el);
		if (!text) continue;
		rows.push({ el, sender, text, time: readTime(el) });
	}
	return { list, rows };
}

function describeChannel(list) {
	const name =
		document.querySelector(SEL.channelName)?.textContent?.trim() ||
		document.title.split(' - ')[0].trim() ||
		'this conversation';
	return list instanceof Element && list.closest(SEL.threadPane) ? `a thread in ${name}` : name;
}

/** Who wrote `messageEl`, or null when Slack is not showing enough to tell. */
export function senderOf(messageEl) {
	const { rows } = readList(messageEl);
	return rows.find((r) => r.el === messageEl)?.sender ?? null;
}

/**
 * The conversation around `messageEl` with the clicked author marked as the target.
 * @returns {null | {channel: string, target: {id: string, name: string}, targetCount: number,
 *   truncated: boolean, messages: Array<{id: string, time: string, author: string, isTarget: boolean, text: string}>}}
 */
export function collectTranscript(messageEl) {
	const { list, rows } = readList(messageEl);
	const target = rows.find((r) => r.el === messageEl)?.sender;
	if (!target) return null;

	const truncated = rows.length > MAX_MESSAGES;
	const kept = truncated ? rows.slice(-MAX_MESSAGES) : rows;
	const messages = kept.map((r, i) => ({
		id: `m${i + 1}`,
		time: r.time,
		author: r.sender.name,
		isTarget: r.sender.id === target.id,
		text: r.text
	}));

	return {
		channel: describeChannel(list),
		target,
		targetCount: messages.filter((m) => m.isTarget).length,
		truncated,
		messages
	};
}
