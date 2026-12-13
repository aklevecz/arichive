import { defineEnvVars } from '@sveltejs/kit/env';

/**
 * An optional variable: unset or empty reads as `undefined`.
 * @param {string | undefined} value
 */
const optional = (value) => value || undefined;

// The environment variables the server reads, imported from `$app/env/private`.
// SvelteKit 3 only exposes variables declared here.
// All three are optional so the site starts without them; /contact then answers 401.
export const variables = defineEnvVars({
	CONTACT_KEY: {
		schema: optional,
		description: 'The key a client passes to /contact as ?sliack=<value> to receive contact info'
	},
	CONTACT_EMAIL: { schema: optional, description: 'Email address returned by /contact' },
	CONTACT_PHONE: { schema: optional, description: 'Phone number returned by /contact' }
});
