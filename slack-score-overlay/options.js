const input = document.getElementById('key');
const status = document.getElementById('status');

function flash(text) {
	status.textContent = text;
	setTimeout(() => (status.textContent = ''), 2500);
}

chrome.storage.local.get('apiKey').then(({ apiKey }) => {
	if (apiKey) input.placeholder = `Saved (ends in ${apiKey.slice(-4)})`;
});

document.getElementById('form').addEventListener('submit', async (event) => {
	event.preventDefault();
	const apiKey = input.value.trim();
	if (!apiKey) return flash('Paste a key first');
	await chrome.storage.local.set({ apiKey });
	input.value = '';
	input.placeholder = `Saved (ends in ${apiKey.slice(-4)})`;
	flash('Saved');
});

document.getElementById('clear').addEventListener('click', async () => {
	await chrome.storage.local.remove('apiKey');
	input.value = '';
	input.placeholder = 'sk-ant-…';
	flash('Removed');
});
