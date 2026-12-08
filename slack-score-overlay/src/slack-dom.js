// Everything that knows about Slack's markup. Slack ships no stable DOM API, so if the
// overlay stops finding people after a Slack update, these selectors are what to fix.

const SEL = {
	message: '[data-qa="message_container"], .c-message_kit__background',
	sender: '[data-qa="message_sender_name"], [data-message-sender], .c-message__sender_button',
	list: '[data-qa="slack_kit_list"], .c-virtual_list__scroll_container, [role="list"]',
	item: '[data-qa="virtual-list-item"], .c-virtual_list__item'
};

// Slack's id for a message: its timestamp, to the microsecond.
const TS = /^\d{10}\.\d{6}$/;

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

/** Who a sender element names. `id` is the Slack member id when the markup carries one. */
export function readSender(senderEl) {
	const name = senderEl?.textContent?.trim();
	if (!name) return null;
	return { id: senderEl.getAttribute('data-message-sender') || '', name };
}

/** Every sender name currently rendered, for hanging score badges on. */
export function senderElements() {
	return [...document.querySelectorAll(SEL.sender)].filter(
		(el) => !el.parentElement?.closest(SEL.sender)
	);
}

/**
 * Who wrote `messageEl`. Slack omits the sender on consecutive messages from one person,
 * so this walks back through the list to the last message that shows one.
 */
export function senderOf(messageEl) {
	const own = readSender(messageEl.querySelector(SEL.sender));
	if (own) return own;
	const list = messageEl.closest(SEL.list) ?? document;
	let sender = null;
	for (const el of list.querySelectorAll(SEL.message)) {
		sender = readSender(el.querySelector(SEL.sender)) ?? sender;
		if (el === messageEl) return sender;
	}
	return null;
}

/** Every message currently rendered. */
export function messageElements() {
	return [...document.querySelectorAll(SEL.message)].filter(
		(el) => !el.parentElement?.closest(SEL.message)
	);
}

/**
 * Slack's id for a message, the same for everyone looking at it, or null when the markup
 * does not carry one. Shared drawings are attached to this.
 */
export function messageKey(messageEl) {
	const candidates = [
		messageEl.closest(SEL.item)?.getAttribute('data-item-key'),
		messageEl.querySelector('[data-ts]')?.getAttribute('data-ts')
	];
	return candidates.find((value) => TS.test(value ?? '')) ?? null;
}

/** The nearest ancestor that scrolls vertically, or null. */
export function scrollBoxOf(el) {
	for (let node = el?.parentElement; node; node = node.parentElement) {
		const { overflowY } = getComputedStyle(node);
		if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) {
			return node;
		}
	}
	return null;
}
