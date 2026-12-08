import { Room, announceScores, connectToRoom, sameString } from './room.js';
import { scoreDue } from './scoring.js';
import { storeMessageEvent, verifySlackSignature } from './slack.js';

const HISTORY_POINTS = 30;

// The extension calls from a chrome-extension:// origin. Access is guarded by the bearer
// token, not by origin, so any origin may ask.
const CORS = {
	'access-control-allow-origin': '*',
	'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
	'access-control-allow-headers': 'authorization, content-type',
	'access-control-max-age': '86400'
};

const json = (body, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json', ...CORS }
	});

async function slackEvents(request, env) {
	const rawBody = await request.text();
	if (!(await verifySlackSignature(request, rawBody, env.SLACK_SIGNING_SECRET))) {
		return new Response('bad signature', { status: 401 });
	}
	const payload = JSON.parse(rawBody);
	// Slack sends this once, when the events URL is first saved.
	if (payload.type === 'url_verification') return json({ challenge: payload.challenge });
	if (payload.type === 'event_callback') await storeMessageEvent(env.DB, payload.event);
	return new Response('ok');
}

async function listScores(env) {
	const people = await env.DB.prepare(
		`SELECT t.user_id, t.name, t.scoring_started_at IS NOT NULL AS scoring,
		   (SELECT COUNT(*) FROM messages m WHERE m.user_id = t.user_id) AS message_count,
		   (SELECT COUNT(*) FROM messages m WHERE m.user_id = t.user_id AND m.ts_num > t.last_scored_ts) AS unscored
		 FROM tracked t ORDER BY t.added_at`
	).all();

	const histories = people.results.length
		? await env.DB.batch(
				people.results.map((p) =>
					env.DB.prepare(
						'SELECT scored_at, overall, enough, result FROM scores WHERE user_id = ? ORDER BY scored_at DESC LIMIT ?'
					).bind(p.user_id, HISTORY_POINTS)
				)
			)
		: [];

	return json({
		people: people.results.map((p, i) => {
			const rows = histories[i].results;
			const latest = rows[0];
			return {
				userId: p.user_id,
				name: p.name,
				messageCount: p.message_count,
				// New messages are waiting for the next scoring run, or one is under way.
				pending: p.unscored > 0 || Boolean(p.scoring),
				score: latest ? { ...JSON.parse(latest.result), scoredAt: latest.scored_at } : null,
				history: rows
					.filter((r) => r.enough)
					.map((r) => ({ at: r.scored_at, overall: r.overall }))
					.reverse()
			};
		})
	});
}

async function track(request, env) {
	const body = await request.json().catch(() => null);
	const userId = String(body?.userId ?? '').trim();
	const name = String(body?.name ?? '').trim();
	if (!/^[UW][A-Z0-9]+$/.test(userId) || !name) {
		return json({ error: 'userId must be a Slack member id and name is required' }, 400);
	}
	await env.DB.prepare(
		`INSERT INTO tracked (user_id, name, added_at) VALUES (?1, ?2, ?3)
		 ON CONFLICT (user_id) DO UPDATE SET name = ?2`
	)
		.bind(userId, name.slice(0, 80), Date.now())
		.run();
	await announceScores(env);
	return listScores(env);
}

async function untrack(userId, env) {
	await env.DB.batch([
		env.DB.prepare('DELETE FROM tracked WHERE user_id = ?').bind(userId),
		env.DB.prepare('DELETE FROM scores WHERE user_id = ?').bind(userId)
	]);
	await announceScores(env);
	return listScores(env);
}

export { Room };

export default {
	async fetch(request, env) {
		const { pathname } = new URL(request.url);

		if (pathname === '/slack/events' && request.method === 'POST') {
			return slackEvents(request, env);
		}

		// The live connection authenticates in its first message, since a browser cannot
		// attach a header to a WebSocket.
		if (pathname === '/live') return connectToRoom(env, request);

		if (pathname.startsWith('/api/')) {
			if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
			const sent = request.headers.get('authorization') ?? '';
			if (!env.ACCESS_TOKEN || !sameString(sent, `Bearer ${env.ACCESS_TOKEN}`)) {
				return json({ error: 'unauthorized' }, 401);
			}
			if (pathname === '/api/scores' && request.method === 'GET') return listScores(env);
			if (pathname === '/api/tracked' && request.method === 'POST') return track(request, env);
			const match = pathname.match(/^\/api\/tracked\/([A-Z0-9]+)$/);
			if (match && request.method === 'DELETE') return untrack(match[1], env);
		}

		return new Response('not found', { status: 404 });
	},

	async scheduled(_controller, env, ctx) {
		ctx.waitUntil(scoreDue(env));
	}
};
