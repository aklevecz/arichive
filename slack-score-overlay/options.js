const url = document.getElementById('url');
const token = document.getElementById('token');
const status = document.getElementById('status');

chrome.storage.local.get(['serverUrl', 'accessToken']).then(({ serverUrl, accessToken }) => {
	url.value = serverUrl ?? '';
	if (accessToken) token.placeholder = `Saved (ends in ${accessToken.slice(-4)})`;
});

document.getElementById('form').addEventListener('submit', async (event) => {
	event.preventDefault();
	const values = { serverUrl: url.value.trim() };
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
