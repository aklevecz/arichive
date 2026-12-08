import Anthropic from '@anthropic-ai/sdk';
import { betaJSONSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/beta/json-schema';
import {
	MODEL,
	SYSTEM_PROMPT,
	RESULT_SCHEMA,
	buildUserMessage,
	normalizeResult
} from './rubric.js';
import { announceScores } from './room.js';
import { readableText, resolveNames } from './slack.js';

// The window a score is based on: the person's newest messages, plus what was said around
// them in the same channels.
const TARGET_MESSAGES = 40;
const CONTEXT_BEFORE_SECONDS = 15 * 60;
const MAX_PER_CHANNEL = 150;
const MAX_TOTAL = 400;

const MAX_PEOPLE_PER_RUN = 10;
// A run that has held its claim this long is assumed dead and may be taken over.
const CLAIM_EXPIRES_MS = 5 * 60 * 1000;

const isoMinute = (seconds) =>
	new Date(seconds * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

/** The recent conversation around one person, or null when they have written nothing. */
export async function buildTranscript(env, person) {
	const own = await env.DB.prepare(
		'SELECT * FROM messages WHERE user_id = ? ORDER BY ts_num DESC LIMIT ?'
	)
		.bind(person.user_id, TARGET_MESSAGES)
		.all();
	if (!own.results.length) return null;

	const channels = new Map(); // channel -> earliest of the person's messages in the window
	for (const row of own.results) {
		channels.set(row.channel, Math.min(channels.get(row.channel) ?? Infinity, row.ts_num));
	}

	// Channels come out newest-first so the total cap drops the stalest conversation.
	const rows = [];
	for (const [channel, earliest] of channels) {
		const around = await env.DB.prepare(
			`SELECT * FROM messages WHERE channel = ? AND ts_num >= ?
			 ORDER BY ts_num DESC LIMIT ?`
		)
			.bind(channel, earliest - CONTEXT_BEFORE_SECONDS, MAX_PER_CHANNEL)
			.all();
		const have = new Set(around.results.map((r) => r.ts));

		// A reply makes no sense without the message that opened its thread.
		const roots = [
			...new Set(
				own.results
					.filter((r) => r.channel === channel && r.thread_ts && !have.has(r.thread_ts))
					.map((r) => r.thread_ts)
			)
		];
		const rootRows = roots.length
			? await env.DB.prepare(
					`SELECT * FROM messages WHERE channel = ? AND ts IN (${roots.map(() => '?').join(',')})`
				)
					.bind(channel, ...roots)
					.all()
			: { results: [] };

		const inChannel = [...rootRows.results, ...around.results].sort((a, b) => a.ts_num - b.ts_num);
		if (rows.length + inChannel.length > MAX_TOTAL && rows.length) break;
		rows.push(...inChannel.slice(-MAX_TOTAL));
	}

	const mentioned = rows.flatMap((r) => [...r.text.matchAll(/<@([A-Z0-9]+)/g)].map((m) => m[1]));
	const names = await resolveNames(
		env,
		[...new Set([...rows.map((r) => r.user_id), ...mentioned])],
		(id) => (id === person.user_id ? person.name : id)
	);

	const idByKey = new Map(rows.map((r, i) => [`${r.channel}:${r.ts}`, `m${i + 1}`]));
	return {
		target: { id: person.user_id, name: names.get(person.user_id) ?? person.name },
		newestTargetTs: own.results[0].ts_num,
		messages: rows.map((r, i) => ({
			id: `m${i + 1}`,
			channel: r.channel,
			thread: r.thread_ts ? (idByKey.get(`${r.channel}:${r.thread_ts}`) ?? '') : '',
			time: isoMinute(r.ts_num),
			author: names.get(r.user_id) ?? r.user_id,
			isTarget: r.user_id === person.user_id,
			text: readableText(r.text, names)
		}))
	};
}

/** Asks Claude for a judgement. Returns null when it declined or did not finish. */
async function judge(env, transcript) {
	const client = new Anthropic({
		apiKey: env.ANTHROPIC_API_KEY,
		...(env.ANTHROPIC_BASE_URL && { baseURL: env.ANTHROPIC_BASE_URL })
	});
	const message = await client.beta.messages
		.stream({
			model: MODEL,
			max_tokens: 32000,
			// If a safety classifier declines the request, the API retries it on the
			// fallback model Anthropic recommends instead of returning the refusal.
			betas: ['server-side-fallback-2026-07-01'],
			fallbacks: 'default',
			system: SYSTEM_PROMPT,
			output_config: { effort: 'medium', format: betaJSONSchemaOutputFormat(RESULT_SCHEMA) },
			messages: [{ role: 'user', content: buildUserMessage(transcript) }]
		})
		.finalMessage();

	if (message.stop_reason !== 'end_turn' || !message.parsed_output) {
		console.warn(`No score for ${transcript.target.id}: stop_reason=${message.stop_reason}`);
		return null;
	}
	return normalizeResult(message.parsed_output, transcript);
}

async function scorePerson(env, person) {
	const now = Date.now();
	// Claim the person so an overlapping run does not pay for the same score twice.
	const claim = await env.DB.prepare(
		`UPDATE tracked SET scoring_started_at = ?1
		 WHERE user_id = ?2 AND (scoring_started_at IS NULL OR scoring_started_at < ?3)`
	)
		.bind(now, person.user_id, now - CLAIM_EXPIRES_MS)
		.run();
	if (!claim.meta.changes) return;

	let coveredUpTo = null;
	try {
		const transcript = await buildTranscript(env, person);
		if (transcript) {
			const result = await judge(env, transcript);
			if (result) {
				await env.DB.prepare(
					'INSERT INTO scores (user_id, scored_at, overall, enough, result) VALUES (?, ?, ?, ?, ?)'
				)
					.bind(
						person.user_id,
						Date.now(),
						result.overall,
						result.enoughEvidence ? 1 : 0,
						JSON.stringify(result)
					)
					.run();
				await announceScores(env);
			}
			// A declined or unfinished assessment also counts as covered: the same messages
			// would get the same outcome, so wait for new ones before trying again.
			coveredUpTo = transcript.newestTargetTs;
		}
	} catch (error) {
		// Network, rate-limit and key errors land here. The claim is released below and
		// the next run tries again.
		if (error instanceof Anthropic.AuthenticationError) {
			console.error('ANTHROPIC_API_KEY was rejected by the API.');
		} else if (error instanceof Anthropic.RateLimitError) {
			console.error(`Rate limited while scoring ${person.user_id}; will retry.`);
		} else if (error instanceof Anthropic.APIError) {
			console.error(`Claude API error ${error.status} for ${person.user_id}: ${error.message}`);
		} else {
			console.error(`Scoring ${person.user_id} failed:`, error);
		}
	} finally {
		await env.DB.prepare(
			`UPDATE tracked SET scoring_started_at = NULL,
			 last_scored_ts = MAX(last_scored_ts, COALESCE(?1, last_scored_ts)) WHERE user_id = ?2`
		)
			.bind(coveredUpTo, person.user_id)
			.run();
	}
}

/** Scores every tracked person who has posted since their last score. */
export async function scoreDue(env) {
	const due = await env.DB.prepare(
		`SELECT t.user_id, t.name FROM tracked t
		 WHERE EXISTS (SELECT 1 FROM messages m WHERE m.user_id = t.user_id AND m.ts_num > t.last_scored_ts)
		   AND (t.scoring_started_at IS NULL OR t.scoring_started_at < ?)
		 ORDER BY t.last_scored_ts LIMIT ?`
	)
		.bind(Date.now() - CLAIM_EXPIRES_MS, MAX_PEOPLE_PER_RUN)
		.all();
	await Promise.all(due.results.map((person) => scorePerson(env, person)));
}
