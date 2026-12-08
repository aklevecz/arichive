import { DurableObject } from 'cloudflare:workers';

// One shared room: everyone with the overlay open holds a WebSocket to it. It relays
// drawing as it happens, keeps finished strokes in the database, and tells clients when
// scores change so nobody waits for their next poll.

const MAX_MESSAGE_BYTES = 100_000;
const MAX_POINTS = 2000;
const MAX_STROKES_SENT = 500;
const HELLO_DEADLINE_MS = 10_000;

const ID = /^[0-9a-f-]{36}$/;
const ANCHOR = /^\d{10}\.\d{6}$/;
const COLOR = /^#[0-9a-f]{6}$/;

export function sameString(a, b) {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

const room = (env) => env.ROOM.get(env.ROOM.idFromName('main'));

/** Opens a client's live connection. */
export const connectToRoom = (env, request) => room(env).fetch(request);

/** Tells every connected overlay to fetch fresh scores. */
export const announceScores = (env) =>
	room(env)
		.fetch('https://room/notify', { method: 'POST' })
		.catch(() => {});

// Points are fractions of the anchor message's box; a stroke may run a little outside it.
const validPoints = (points) =>
	Array.isArray(points) &&
	points.length > 0 &&
	points.length <= MAX_POINTS &&
	points.every(
		(p) =>
			Array.isArray(p) && p.length === 2 && p.every((n) => Number.isFinite(n) && Math.abs(n) <= 50)
	);

const validStroke = (m) =>
	ID.test(m.id) && ANCHOR.test(m.anchor) && COLOR.test(m.color) && validPoints(m.points);

export class Room extends DurableObject {
	constructor(ctx, env) {
		super(ctx, env);
		// Keep-alive pings are answered without waking the room.
		ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
	}

	async fetch(request) {
		if (new URL(request.url).pathname === '/notify') {
			this.broadcast({ t: 'scores' });
			return new Response('ok');
		}
		if (request.headers.get('upgrade') !== 'websocket') {
			return new Response('expected a websocket', { status: 426 });
		}

		// Connections that never introduced themselves are dropped when the next one arrives.
		for (const ws of this.ctx.getWebSockets()) {
			const state = ws.deserializeAttachment();
			if (!state?.name && Date.now() - state?.at > HELLO_DEADLINE_MS) ws.close(1008, 'no hello');
		}

		const [client, server] = Object.values(new WebSocketPair());
		this.ctx.acceptWebSocket(server);
		server.serializeAttachment({ at: Date.now() });
		return new Response(null, { status: 101, webSocket: client });
	}

	members() {
		return this.ctx.getWebSockets().filter((ws) => ws.deserializeAttachment()?.name);
	}

	broadcast(message, except) {
		const text = JSON.stringify(message);
		for (const ws of this.members()) {
			if (ws === except) continue;
			try {
				ws.send(text);
			} catch {
				// The socket is closing; its close event tidies up.
			}
		}
	}

	announcePresence(leaving) {
		const people = this.members()
			.filter((ws) => ws !== leaving)
			.map((ws) => ws.deserializeAttachment().name);
		this.broadcast({ t: 'presence', people }, leaving);
	}

	async webSocketMessage(ws, raw) {
		if (typeof raw !== 'string' || raw.length > MAX_MESSAGE_BYTES) return;
		let m;
		try {
			m = JSON.parse(raw);
		} catch {
			return;
		}
		const me = ws.deserializeAttachment();

		if (m?.t === 'hello') {
			const token = String(m.token ?? '');
			if (!this.env.ACCESS_TOKEN || !sameString(token, this.env.ACCESS_TOKEN)) {
				return ws.close(1008, 'unauthorized');
			}
			const name =
				String(m.name ?? '')
					.trim()
					.slice(0, 40) || 'Someone';
			ws.serializeAttachment({ ...me, name });
			const strokes = await this.env.DB.prepare(
				'SELECT id, anchor, author, color, points FROM strokes ORDER BY created_at DESC LIMIT ?'
			)
				.bind(MAX_STROKES_SENT)
				.all();
			ws.send(
				JSON.stringify({
					t: 'welcome',
					strokes: strokes.results.reverse().map((s) => ({ ...s, points: JSON.parse(s.points) }))
				})
			);
			return this.announcePresence();
		}

		// Everything below needs a completed hello.
		if (!me?.name || !m) return;

		switch (m.t) {
			case 'draw': // a stroke in progress: `points` are the ones added since the last message
				if (validStroke(m)) {
					this.broadcast(
						{
							t: 'draw',
							id: m.id,
							anchor: m.anchor,
							color: m.color,
							author: me.name,
							points: m.points
						},
						ws
					);
				}
				break;
			case 'commit': {
				if (!validStroke(m)) break;
				const stroke = {
					id: m.id,
					anchor: m.anchor,
					author: me.name,
					color: m.color,
					points: m.points
				};
				await this.env.DB.prepare(
					`INSERT INTO strokes (id, anchor, author, color, points, created_at)
					 VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`
				)
					.bind(
						stroke.id,
						stroke.anchor,
						stroke.author,
						stroke.color,
						JSON.stringify(stroke.points),
						Date.now()
					)
					.run();
				this.broadcast({ t: 'stroke', stroke }, ws);
				break;
			}
			case 'remove':
				if (!ID.test(m.id)) break;
				await this.env.DB.prepare('DELETE FROM strokes WHERE id = ?').bind(m.id).run();
				this.broadcast({ t: 'remove', id: m.id }, ws);
				break;
			case 'clear':
				await this.env.DB.prepare('DELETE FROM strokes').run();
				this.broadcast({ t: 'clear' }, ws);
				break;
		}
	}

	webSocketClose(ws) {
		try {
			ws.close(1000); // completes the closing handshake
		} catch {
			// already closed
		}
		this.announcePresence(ws);
	}

	webSocketError(ws) {
		this.announcePresence(ws);
	}
}
