const test = require('node:test');
const assert = require('node:assert/strict');
const { translate } = require('../src/translator.js');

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
