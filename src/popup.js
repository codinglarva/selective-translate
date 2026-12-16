const drag = document.getElementById('drag');

chrome.storage.local.get('dragEnabled').then(({ dragEnabled = true }) => {
  drag.checked = dragEnabled;
});
drag.addEventListener('change', () => {
  chrome.storage.local.set({ dragEnabled: drag.checked });
});
document.getElementById('paragraph').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'start-paragraph-mode' });
  window.close();
});
