import adapter from '@sveltejs/adapter-cloudflare';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [
		// SvelteKit 3 takes its config here; there is no svelte.config.js.
		// adapter-cloudflare builds a Worker with Static Assets from wrangler.jsonc.
		// Deploy with `wrangler deploy` (NOT Pages).
		sveltekit({
			adapter: adapter({
				// Workers AI and Vectorize have no local simulator, so `npm run dev` connects to
				// Cloudflare for them and needs `wrangler login`. `npm run dev:local` skips that:
				// pages and D1 work, embedding and search report an error.
				platformProxy: { remoteBindings: process.env.LOCAL_ONLY !== '1' }
			})
		})
	]
});
