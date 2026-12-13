# arichive

Personal site and archive of Ariel Klevecz — projects, writing, AR posters, and experiments. Live at [klevecz.net](https://klevecz.net).

## Stack

- [SvelteKit 3](https://svelte.dev/docs/kit) (Svelte 5 runes) + Vite 8. Needs Node 22.17 or newer.
  Config lives in `vite.config.js` (there is no `svelte.config.js`) and shared code is imported
  as `#lib/...`.
- [mdsvex](https://mdsvex.pngwn.io) for markdown writing/research content in `src/lib/content/`
- Three.js for the WebGL background
- Deployed as a Cloudflare **Worker with Static Assets** via `@sveltejs/adapter-cloudflare`
  (config in `wrangler.jsonc`). The adapter no longer supports Cloudflare Pages.

## Development

```sh
npm install
cp .env.example .env   # fill in contact endpoint values
npm run dev            # Vite dev server
npm run preview        # builds, then `wrangler dev`: the production build in the Worker runtime
npm run check          # type-check
```

## Deploy

```sh
npm run deploy         # builds, then `wrangler deploy` → Cloudflare Worker
```

The build copies `wrangler.jsonc` into its output and `wrangler deploy` reads that copy, so
rebuild after changing `wrangler.jsonc`.

### Moving klevecz.net from Pages to the Worker (one time)

The site used to deploy as a Cloudflare Pages project. SvelteKit 3's adapter refuses to build on
Pages, so Git-triggered Pages builds fail from this change on; the live site keeps serving its
last good build until the domain moves.

1. `npx wrangler login`, then `npm run deploy`. This creates the `arichive` Worker (change
   `name` in `wrangler.jsonc` first if you want another name) on a `*.workers.dev` URL.
2. Set the contact values on the Worker: `npx wrangler secret put CONTACT_KEY`, and the same for
   `CONTACT_EMAIL` and `CONTACT_PHONE`.
3. Check the `workers.dev` URL, including `/ai` → contact.
4. In the Cloudflare dashboard, remove `klevecz.net` from the Pages project's custom domains and
   add it to the Worker (Settings → Domains & Routes).
5. Optionally connect the Worker to this GitHub repo (Workers Builds) with build command
   `npm run build` and deploy command `npx wrangler deploy`, then turn off or delete the Pages
   project.

## Notes

- `src/lib/projectToImages.json` is generated — run `node collectProjectImgs.cjs` after adding/removing images under `static/projects/`.
- The contact endpoint (`/contact`) reads `CONTACT_KEY`, `CONTACT_EMAIL`, `CONTACT_PHONE`, declared in `src/env.js` and imported from `$app/env/private`. Locally they come from `.env`; in production they are Worker secrets (see above).
- `src/lib/components/webgl-background.svelte` is not used by any route and is excluded from type-checking.
- `research-tool/` is a separate SvelteKit app (knowledge-base tool) with its own deploy config.

## TODO

- Ticketing sites
- better recap of flowers
- RSVP site
- BAO LORA
- wheresthefuckingparty.com
- size the flowers properly
- AI Gallery
