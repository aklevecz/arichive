// Everything that talks to Slack: verifying and storing incoming events, and looking up
// display names.

const encoder = new TextEncoder();
const FIVE_MINUTES = 5 * 60;
const NAME_TTL_MS = 24 * 60 * 60 * 1000;

const hexToBytes = (hex) =>
	new Uint8Array((hex.match(/.{2}/g) ?? []).map((byte) => Number.parseInt(byte, 16)));

/** True when the request body was signed by Slack with this app's signing secret. */
export async function verifySlackSignature(request, rawBody, signingSecret) {
	const timestamp = request.headers.get('x-slack-request-timestamp') ?? '';
	const signature = request.headers.get('x-slack-signature') ?? '';
	if (!signingSecret || !/^v0=[0-9a-f]{64}$/.test(signature)) return false;
	// An old timestamp means a captured request is being replayed.
	if (Math.abs(Date.now() / 1000 - Number(timestamp)) > FIVE_MINUTES) return false;

	const key = await crypto.subtle.importKey(
		'raw',
		encoder.encode(signingSecret),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['verify']
	);
	return crypto.subtle.verify(
		'HMAC',
		key,
		hexToBytes(signature.slice(3)),
		encoder.encode(`v0:${timestamp}:${rawBody}`)
	);
}

const upsert = (db, channel, m) =>
	db
		.prepare(
			`INSERT INTO messages (channel, ts, ts_num, user_id, thread_ts, text)
			 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
			 ON CONFLICT (channel, ts) DO UPDATE SET text = ?6, thread_ts = ?5`
		)
		.bind(
			channel,
			m.ts,
			Number.parseFloat(m.ts),
			m.user,
			m.thread_ts && m.thread_ts !== m.ts ? m.thread_ts : null,
			m.text || (m.files?.length ? '[shared a file]' : '')
		)
		.run();

/** Applies one Slack `message` event to the stored conversation. */
export async function storeMessageEvent(db, event) {
	if (event?.type !== 'message' || !event.channel) return;

	if (event.subtype === 'message_deleted') {
		await db
			.prepare('DELETE FROM messages WHERE channel = ? AND ts = ?')
			.bind(event.channel, event.deleted_ts)
			.run();
		return;
	}

	// An edit carries the new version in `message`; everything else is the message itself.
	const message = event.subtype === 'message_changed' ? event.message : event;
	const written = [undefined, 'thread_broadcast', 'file_share'].includes(message?.subtype);
	if (!written || !message.user || !message.ts || message.bot_id) return;
	if (!message.text && !message.files?.length) return;

	await upsert(db, event.channel, message);
}

async function lookUpName(env, userId) {
	if (!env.SLACK_BOT_TOKEN) return null;
	const base = env.SLACK_API_URL || 'https://slack.com/api';
	try {
		const response = await fetch(`${base}/users.info?user=${encodeURIComponent(userId)}`, {
			headers: { authorization: `Bearer ${env.SLACK_BOT_TOKEN}` }
		});
		const data = await response.json();
		if (!data.ok) return null;
		return data.user?.profile?.display_name || data.user?.real_name || data.user?.name || null;
	} catch {
		return null;
	}
}

/**
 * Display names for a set of Slack user ids, from the cache where fresh and from Slack
 * otherwise. Ids that cannot be resolved map to `fallback(id)`.
 * @returns {Promise<Map<string, string>>}
 */
export async function resolveNames(env, userIds, fallback = (id) => id) {
	const names = new Map();
	if (!userIds.length) return names;

	const cached = await env.DB.prepare(
		`SELECT user_id, name, fetched_at FROM users WHERE user_id IN (${userIds.map(() => '?').join(',')})`
	)
		.bind(...userIds)
		.all();
	const now = Date.now();
	const stale = new Map();
	for (const row of cached.results) {
		if (now - row.fetched_at < NAME_TTL_MS) names.set(row.user_id, row.name);
		else stale.set(row.user_id, row.name);
	}

	await Promise.all(
		userIds
			.filter((id) => !names.has(id))
			.map(async (id) => {
				const name = await lookUpName(env, id);
				if (name) {
					await env.DB.prepare(
						`INSERT INTO users (user_id, name, fetched_at) VALUES (?1, ?2, ?3)
						 ON CONFLICT (user_id) DO UPDATE SET name = ?2, fetched_at = ?3`
					)
						.bind(id, name, now)
						.run();
				}
				names.set(id, name ?? stale.get(id) ?? fallback(id));
			})
	);
	return names;
}

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>' };

/** Slack's wire format (`<@U123>`, `<https://x|label>`, `&amp;`) as readable text. */
export function readableText(text, names) {
	return text
		.replace(/<@([A-Z0-9]+)(?:\|[^>]*)?>/g, (_, id) => `@${names.get(id) ?? id}`)
		.replace(/<#[A-Z0-9]+\|([^>]*)>/g, '#$1')
		.replace(/<!(here|channel|everyone)(?:\|[^>]*)?>/g, '@$1')
		.replace(/<([^|>\s]+)\|([^>]+)>/g, '$2 ($1)')
		.replace(/<((?:https?|mailto):[^>\s]+)>/g, '$1')
		.replace(/&(?:amp|lt|gt);/g, (entity) => ENTITIES[entity]);
}
