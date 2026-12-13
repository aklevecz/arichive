import { env } from 'cloudflare:workers';
import { listEntries } from '#lib/server/kb.js';

/** Server-load recent entries (optionally filtered by ?thinker=). */
export async function load({ url }) {
	const thinker = url.searchParams.get('thinker') ?? undefined;

	if (!env.DB) {
		// No D1 binding configured: render the page, no data.
		return { entries: [], thinker, unavailable: true };
	}

	try {
		const entries = await listEntries(env, { thinker });
		return { entries, thinker, unavailable: false };
	} catch (err) {
		return {
			entries: [],
			thinker,
			unavailable: false,
			error: err instanceof Error ? err.message : 'Failed to load entries'
		};
	}
}
