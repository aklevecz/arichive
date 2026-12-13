// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
	}
}

declare module 'svelte/elements' {
	interface HTMLAnchorAttributes {
		/** An `<a>` inside `<svg>` is an SVG element and takes `transform` (the homepage uses one). */
		transform?: string | null;
	}
}

export {};
