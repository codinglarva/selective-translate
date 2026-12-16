chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['src/translator.js', 'src/content.js'],
    });
  } catch (error) {
    console.warn('Selective Translate: 이 페이지에서는 실행할 수 없습니다.', error);
  }
});
