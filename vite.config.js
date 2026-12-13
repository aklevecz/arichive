import adapter from '@sveltejs/adapter-cloudflare';
import { sveltekit } from '@sveltejs/kit/vite';
import { mdsvex } from 'mdsvex';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [
		// SvelteKit 3 takes its config here; there is no svelte.config.js.
		// `extensions` and `preprocess` let mdsvex compile the .md files in src/lib/content.
		sveltekit({
			adapter: adapter(),
			extensions: ['.svelte', '.md'],
			preprocess: [mdsvex({ extensions: ['.md'] })]
		})
	]
});
