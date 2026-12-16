(() => {
  const SUPPORTED = ['en', 'ko'];
  const HANGUL = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/;
  const DETECT_TIMEOUT_MS = 1500;
  const translators = new WeakMap();
  const detectors = new WeakMap();

  const usable = (api) => !!api && typeof api.availability === 'function' && typeof api.create === 'function';

  function supported(api = globalThis.Translator) {
    return usable(api);
  }

  function detectorFor(api) {
    if (!detectors.has(api)) {
      const ready = (async () => {
        if ((await api.availability({ expectedInputLanguages: SUPPORTED })) === 'unavailable') return null;
        return api.create({ expectedInputLanguages: SUPPORTED });
      })();
      ready.catch(() => detectors.delete(api));
      detectors.set(api, ready);
    }
    return detectors.get(api);
  }

  // 감지 모델 준비가 늦으면 기다리지 않고 글자 기준 판단으로 넘어간다. 준비는 뒤에서 계속된다.
  async function topLanguage(text, api, timeout) {
    if (!usable(api)) return null;
    const detecting = (async () => {
      const detector = await detectorFor(api);
      const results = detector ? await detector.detect(text) : null;
      return (results && results[0]) || null;
    })().catch(() => null);
    const waiting = new Promise((resolve) => setTimeout(resolve, timeout, null));
    return Promise.race([detecting, waiting]);
  }

  // 'en' | 'ko' | null(영·한이 아님). 한글 비중을 먼저 보고, 그다음 Chrome 내장 LanguageDetector를 쓴다.
  async function detect(text, { api = globalThis.LanguageDetector, timeout = DETECT_TIMEOUT_MS } = {}) {
    const letters = text.match(/\p{L}/gu) || [];
    if (!letters.length) return null;
    const hangul = letters.filter((letter) => HANGUL.test(letter)).length;
    if (hangul / letters.length >= 0.5) return 'ko';

    const top = await topLanguage(text, api, timeout);
    const language = top && top.detectedLanguage;
    if (SUPPORTED.includes(language)) return language;
    // 짧은 영어는 감지가 불확실하므로, 라틴 문자뿐이면 확신이 높은 다른 언어가 아닌 한 영어로 본다.
    if (!letters.every((letter) => /[a-z]/i.test(letter))) return null;
    return language && language !== 'und' && top.confidence >= 0.7 ? null : 'en';
  }

  // Chrome 내장 Translator API만 사용한다. 네트워크 요청을 직접 보내지 않는다.
  async function translate(
    text,
    { source = 'en', target = 'ko', onStatus = () => {}, api = globalThis.Translator } = {},
  ) {
    if (!usable(api)) return { ok: false, reason: 'unsupported' };
    const pair = { sourceLanguage: source, targetLanguage: target };
    try {
      const availability = await api.availability(pair);
      if (availability === 'unavailable') return { ok: false, reason: 'pair-unavailable' };

      if (!translators.has(api)) translators.set(api, new Map());
      const cache = translators.get(api);
      const key = `${source}>${target}`;
      let translator = cache.get(key);
      if (!translator) {
        const needsDownload = availability !== 'available';
        if (needsDownload) onStatus({ state: 'downloading', progress: 0 });
        translator = await api.create({
          ...pair,
          monitor(monitor) {
            if (!needsDownload) return;
            monitor.addEventListener('downloadprogress', (event) => {
              onStatus({ state: 'downloading', progress: event.loaded });
            });
          },
        });
        cache.set(key, translator);
      }

      onStatus({ state: 'translating' });
      return { ok: true, text: await translator.translate(text) };
    } catch (error) {
      return { ok: false, reason: 'error', message: String((error && error.message) || error) };
    }
  }

  const engine = { translate, detect, supported };
  globalThis.SelectiveTranslateEngine = engine;
  if (typeof module !== 'undefined' && module.exports) module.exports = engine;
})();
