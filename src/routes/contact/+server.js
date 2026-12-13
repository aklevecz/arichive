import { json } from '@sveltejs/kit';
import { CONTACT_KEY, CONTACT_EMAIL, CONTACT_PHONE } from '$app/env/private';

/** @type {import('./$types').RequestHandler} */
export async function GET({ url }) {
	const key = url.searchParams.get('sliack');
	if (!CONTACT_KEY || key !== CONTACT_KEY) {
		return new Response('Unauthorized', { status: 401 });
	}
	await new Promise((resolve) => setTimeout(resolve, 1000));
	return json({ email: CONTACT_EMAIL, phone: CONTACT_PHONE });
}
