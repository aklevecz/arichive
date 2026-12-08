const url = document.getElementById('url');
const token = document.getElementById('token');
const name = document.getElementById('name');
const status = document.getElementById('status');

chrome.storage.local
	.get(['serverUrl', 'accessToken', 'displayName'])
	.then(({ serverUrl, accessToken, displayName }) => {
		url.value = serverUrl ?? '';
		name.value = displayName ?? '';
		if (accessToken) token.placeholder = `Saved (ends in ${accessToken.slice(-4)})`;
	});

document.getElementById('form').addEventListener('submit', async (event) => {
	event.preventDefault();
	const values = { serverUrl: url.value.trim(), displayName: name.value.trim() };
	// An empty token field means "keep the one already saved".
	if (token.value.trim()) values.accessToken = token.value.trim();
	await chrome.storage.local.set(values);
	if (values.accessToken) {
		token.value = '';
		token.placeholder = `Saved (ends in ${values.accessToken.slice(-4)})`;
	}
	status.textContent = 'Saved';
	setTimeout(() => (status.textContent = ''), 2500);
});
