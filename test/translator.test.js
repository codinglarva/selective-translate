const test = require('node:test');
const assert = require('node:assert/strict');
const { translate, detect, supported } = require('../src/translator.js');

function fakeApi({ availability = 'available', progress = [], createError } = {}) {
  const calls = { create: [], translate: [] };
  return {
    calls,
    availability: async (pair) => {
      calls.pair = pair;
      return availability;
    },
    create: async (options) => {
      calls.create.push(options);
      if (createError) throw createError;
      const listeners = [];
      options.monitor({ addEventListener: (type, fn) => type === 'downloadprogress' && listeners.push(fn) });
      for (const loaded of progress) listeners.forEach((fn) => fn({ loaded }));
      return {
        translate: async (text) => {
          calls.translate.push(text);
          return `ko:${text}`;
        },
      };
    },
  };
}

test('Translator API가 없으면 unsupported를 돌려준다', async () => {
  assert.deepEqual(await translate('Hello', { api: undefined }), { ok: false, reason: 'unsupported' });
});

test('영어→한국어 쌍을 쓸 수 없으면 pair-unavailable을 돌려주고 생성하지 않는다', async () => {
  const api = fakeApi({ availability: 'unavailable' });
  assert.deepEqual(await translate('Hello', { api }), { ok: false, reason: 'pair-unavailable' });
  assert.equal(api.calls.create.length, 0);
});

test('사용 가능하면 영어→한국어로 번역하고 다운로드 상태는 알리지 않는다', async () => {
  const api = fakeApi({ progress: [0, 1] });
  const statuses = [];
  const result = await translate('Hello', { api, onStatus: (s) => statuses.push(s) });
  assert.deepEqual(result, { ok: true, text: 'ko:Hello' });
  assert.deepEqual(api.calls.pair, { sourceLanguage: 'en', targetLanguage: 'ko' });
  assert.equal(api.calls.create[0].sourceLanguage, 'en');
  assert.equal(api.calls.create[0].targetLanguage, 'ko');
  assert.deepEqual(statuses, [{ state: 'translating' }]);
});

test('언어 팩 다운로드가 필요하면 진행률을 알린 뒤 번역한다', async () => {
  const api = fakeApi({ availability: 'downloadable', progress: [0.25, 1] });
  const statuses = [];
  const result = await translate('Hello', { api, onStatus: (s) => statuses.push(s) });
  assert.equal(result.ok, true);
  assert.deepEqual(statuses, [
    { state: 'downloading', progress: 0 },
    { state: 'downloading', progress: 0.25 },
    { state: 'downloading', progress: 1 },
    { state: 'translating' },
  ]);
});

test('같은 API에서는 번역기를 한 번만 만든다', async () => {
  const api = fakeApi();
  await translate('One', { api });
  await translate('Two', { api });
  assert.equal(api.calls.create.length, 1);
  assert.deepEqual(api.calls.translate, ['One', 'Two']);
});

test('번역기 생성이 실패하면 error와 사유를 돌려준다', async () => {
  const api = fakeApi({ createError: new Error('NotAllowedError') });
  assert.deepEqual(await translate('Hello', { api }), { ok: false, reason: 'error', message: 'NotAllowedError' });
});

test('언어 쌍마다 번역기를 따로 만들고 재사용한다', async () => {
  const api = fakeApi();
  await translate('안녕', { api, source: 'ko', target: 'en' });
  assert.deepEqual(api.calls.pair, { sourceLanguage: 'ko', targetLanguage: 'en' });
  await translate('Hello', { api });
  await translate('또', { api, source: 'ko', target: 'en' });
  assert.equal(api.calls.create.length, 2);
  assert.equal(api.calls.create[0].sourceLanguage, 'ko');
  assert.equal(api.calls.create[1].sourceLanguage, 'en');
});

test('supported는 Translator API 유무를 알려준다', () => {
  assert.equal(supported(undefined), false);
  assert.equal(supported(fakeApi()), true);
});

function fakeDetector(results, { availability = 'available' } = {}) {
  const calls = { create: 0, detect: [] };
  return {
    calls,
    availability: async () => availability,
    create: async () => {
      calls.create += 1;
      return {
        detect: async (text) => {
          calls.detect.push(text);
          return results;
        },
      };
    },
  };
}

test('한글이 절반 이상이면 감지기 없이 한국어로 본다', async () => {
  const api = fakeDetector([{ detectedLanguage: 'en', confidence: 0.9 }]);
  assert.equal(await detect('React 컴포넌트를 사용합니다', { api }), 'ko');
  assert.equal(api.calls.create, 0);
});

test('내장 감지 결과가 영어·한국어면 그대로 쓰고 감지기를 재사용한다', async () => {
  const api = fakeDetector([{ detectedLanguage: 'en', confidence: 0.9 }]);
  assert.equal(await detect('Apples are red.', { api }), 'en');
  assert.equal(await detect('They grow on trees.', { api }), 'en');
  assert.equal(api.calls.create, 1);
});

test('짧은 영어처럼 감지가 불확실하면 라틴 문자만 있을 때 영어로 본다', async () => {
  assert.equal(await detect('Sign in', { api: fakeDetector([{ detectedLanguage: 'und', confidence: 0.3 }]) }), 'en');
  assert.equal(await detect('Sign in', { api: fakeDetector([{ detectedLanguage: 'fr', confidence: 0.4 }]) }), 'en');
  assert.equal(await detect('Sign in', { api: undefined }), 'en');
});

test('영·한이 아닌 언어와 글자가 없는 선택은 null이다', async () => {
  const french = fakeDetector([{ detectedLanguage: 'fr', confidence: 0.95 }]);
  assert.equal(await detect('Les pommes sont rouges', { api: french }), null);
  const japanese = fakeDetector([{ detectedLanguage: 'ja', confidence: 0.99 }]);
  assert.equal(await detect('りんごは赤いです', { api: japanese }), null);
  assert.equal(await detect('りんごは赤いです', { api: undefined }), null);
  assert.equal(await detect('1234 5678', { api: undefined }), null);
});

test('감지기를 쓸 수 없거나 오류가 나도 글자 기준으로 판단한다', async () => {
  assert.equal(await detect('Hello there', { api: fakeDetector([], { availability: 'unavailable' }) }), 'en');
  const broken = { availability: async () => 'available', create: async () => { throw new Error('x'); } };
  assert.equal(await detect('Hello there', { api: broken }), 'en');
});

test('감지 모델 준비가 늦으면 기다리지 않고 글자 기준으로 판단한다', async () => {
  const stuck = { availability: async () => 'downloadable', create: () => new Promise(() => {}) };
  assert.equal(await detect('Hello there', { api: stuck, timeout: 10 }), 'en');
  assert.equal(await detect('りんごは赤いです', { api: stuck, timeout: 10 }), null);
});
