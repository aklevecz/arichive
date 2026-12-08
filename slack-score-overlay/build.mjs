import { build } from 'esbuild';

await build({
	entryPoints: { background: 'src/background.js', content: 'src/content.js' },
	outdir: 'dist',
	bundle: true,
	format: 'iife',
	target: 'chrome120',
	minify: true,
	tsconfigRaw: '{}', // ignore the site's jsconfig one directory up
	logLevel: 'info'
});
