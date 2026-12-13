# Research Tool

A reading-and-explaining loop that compounds into a knowledge base, built around
the platforms-and-power research (the *ariel app* + *membrane/interception* thesis,
and the seven anchor thinkers: McLuhan, Latour, Marx, Debord, Foucault, Deleuze, Han).

**Highlight a passage → get an explanation framed by the thesis → save it → search it.**

This is a self-contained app that deploys as its own **Cloudflare Worker** (not Pages).
It lives inside the `arichive` repo for now but shares nothing with it — it can be
split into a standalone repo later (`git subtree split --prefix=research-tool`).

## Stack

- **SvelteKit 3** (Svelte 5, Vite 8) + `@sveltejs/adapter-cloudflare` → Cloudflare **Worker with
  Static Assets**. Needs Node 22.17 or newer. Config lives in `vite.config.js` (there is no
  `svelte.config.js`), shared code is imported as `#lib/...`, and bindings come from
  `import { env } from 'cloudflare:workers'` rather than `event.platform`.
- **Claude** (`claude-opus-4-8`) for explanations — the thesis + seven-thinkers framework is
  prompt-cached in the system block, and responses use structured outputs so every entry
  comes back with explanation + thinker/concept tags
- **D1** (SQLite) — canonical store for entries
- **Vectorize** + **Workers AI** (`bge-base-en-v1.5`, 768-dim) — semantic search, no second API key

## API (extension-ready: JSON + CORS)

- `POST /api/explain` — `{ highlight, context?, sourceTitle? }` → structured explanation (not saved)
- `POST /api/kb` — save an entry → D1 + Vectorize
- `GET  /api/kb?thinker=Foucault` — list recent entries
- `GET  /api/kb/search?q=modulation` — semantic search

A browser extension can later POST to these same endpoints from any page.

## One-time setup

```sh
cd research-tool
npm install

# 1. Create the D1 database, then paste the printed database_id into wrangler.jsonc
npx wrangler d1 create research_kb

# 2. Create the Vectorize index (768 dims, cosine — matches bge-base-en-v1.5)
npx wrangler vectorize create research-kb-index --dimensions=768 --metric=cosine

# 3. Apply the schema
npm run db:migrate          # remote (deployed DB)
# npm run db:migrate:local  # local dev DB

# 4. Set the Claude API key as a secret (for the deployed Worker)
npx wrangler secret put ANTHROPIC_API_KEY

# For local dev, also create .dev.vars from the example:
cp .dev.vars.example .dev.vars   # then edit in your key
```

## Develop

```sh
npm run dev            # Vite dev server: local D1, real Workers AI + Vectorize
npm run dev:local      # same, without connecting to Cloudflare
npm run preview        # builds, then `wrangler dev`: the production build in the real Worker runtime
npm run check          # type-check
```

Workers AI and Vectorize have no local simulator, so `npm run dev` and `npm run preview` connect
to the real ones and need `npx wrangler login` first (they stop at startup without it). D1 always
runs locally in dev, under `.wrangler/`; apply the schema once with `npm run db:migrate:local`.

`npm run dev:local` starts without a Cloudflare login. Pages, the D1-backed list and
`/api/explain` work; saving and searching return an error because they need embeddings.

## Deploy

```sh
npm run deploy         # builds, then `wrangler deploy` → Cloudflare Worker
```

The build copies `wrangler.jsonc` into its output (`.svelte-kit/cloudflare/worker/`) and
`wrangler deploy` reads that copy, so rebuild after changing `wrangler.jsonc`.
