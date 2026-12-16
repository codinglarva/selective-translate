(() => {
  const LANGUAGE_PAIR = { sourceLanguage: 'en', targetLanguage: 'ko' };
  const translators = new WeakMap();

  // Chrome 내장 Translator API만 사용한다. 네트워크 요청을 직접 보내지 않는다.
  async function translate(text, { onStatus = () => {}, api = globalThis.Translator } = {}) {
    if (!api || typeof api.availability !== 'function' || typeof api.create !== 'function') {
      return { ok: false, reason: 'unsupported' };
    }
    try {
      const availability = await api.availability(LANGUAGE_PAIR);
      if (availability === 'unavailable') return { ok: false, reason: 'pair-unavailable' };

      let translator = translators.get(api);
      if (!translator) {
        const needsDownload = availability !== 'available';
        if (needsDownload) onStatus({ state: 'downloading', progress: 0 });
        translator = await api.create({
          ...LANGUAGE_PAIR,
          monitor(monitor) {
            if (!needsDownload) return;
            monitor.addEventListener('downloadprogress', (event) => {
              onStatus({ state: 'downloading', progress: event.loaded });
            });
          },
        });
        translators.set(api, translator);
      }

      onStatus({ state: 'translating' });
      return { ok: true, text: await translator.translate(text) };
    } catch (error) {
      return { ok: false, reason: 'error', message: String((error && error.message) || error) };
    }
  }

  const engine = { translate };
  globalThis.SelectiveTranslateEngine = engine;
  if (typeof module !== 'undefined' && module.exports) module.exports = engine;
})();
