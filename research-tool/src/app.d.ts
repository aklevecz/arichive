/// <reference types="@cloudflare/workers-types" />

// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
	}

	/** The bindings from wrangler.jsonc, read with `import { env } from 'cloudflare:workers'`. */
	namespace Cloudflare {
		interface Env {
			DB: D1Database;
			AI: Ai;
			VECTORIZE: VectorizeIndex;
			ANTHROPIC_API_KEY?: string;
		}
	}
}

export {};
