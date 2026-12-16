const TOGGLE = { type: 'toggle-paragraph-mode' };

async function toggleParagraphMode() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || !tab.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, TOGGLE);
  } catch {
    // 설치·업데이트 전에 열려 있던 탭에는 content script가 없으므로 이 탭에만 주입한다.
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['src/translator.js', 'src/content.js'],
      });
      await chrome.tabs.sendMessage(tab.id, TOGGLE);
    } catch (error) {
      console.warn('Selective Translate: 이 페이지에서는 실행할 수 없습니다.', error);
    }
  }
}

async function updateBadge() {
  const { dragEnabled = true } = await chrome.storage.local.get('dragEnabled');
  await chrome.action.setBadgeBackgroundColor({ color: '#5f6368' });
  await chrome.action.setBadgeText({ text: dragEnabled ? '' : 'OFF' });
}

chrome.commands.onCommand.addListener((command) => {
  if (command === TOGGLE.type) toggleParagraphMode();
});
chrome.runtime.onMessage.addListener((message) => {
  if (message && message.type === 'start-paragraph-mode') toggleParagraphMode();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.dragEnabled) updateBadge();
});
chrome.runtime.onInstalled.addListener(updateBadge);
chrome.runtime.onStartup.addListener(updateBadge);
