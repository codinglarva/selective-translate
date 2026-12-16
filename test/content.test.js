const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

const PAGE = `<!doctype html><html><body>
  <main>
    <h1 id="title">Release notes</h1>
    <p id="target">Hello <a href="https://example.com/">world</a>.
      <span style="display:none">hidden text</span>
      <span style="position:absolute;width:1px;height:1px;overflow:hidden">screen reader only</span>
      <button id="inner-button">Copy</button>
    </p>
    <p id="inline">Run <code>npm install</code> first.<br>Then re<br style="display:none">start <span style="visibility:hidden">gone <b style="visibility:visible">now</b></span></p>
    <pre id="code">const a = 1;</pre>
    <button id="button">Subscribe</button>
    <a id="link" href="https://example.com/next">Next page</a>
  </main>
</body></html>`;

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(translate) {
  const dom = new JSDOM(PAGE, { url: 'https://example.com/' });
  const { window } = dom;
  globalThis.window = window;
  globalThis.document = window.document;
  delete globalThis.__selectiveTranslate;
  const calls = [];
  globalThis.SelectiveTranslateEngine = {
    translate: async (text, options) => {
      calls.push(text);
      return translate(text, options);
    },
  };
  delete require.cache[require.resolve('../src/content.js')];
  require('../src/content.js');

  const root = window.document.getElementById('selective-translate-root').shadowRoot;
  const fire = (id, type) => {
    const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, composed: true });
    window.document.getElementById(id).dispatchEvent(event);
    return event;
  };
  const key = (name) =>
    window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true }));
  return {
    window,
    calls,
    fire,
    key,
    bubble: root.querySelector('.bubble'),
    body: root.querySelector('.body'),
    hint: root.querySelector('.hint'),
    outline: root.querySelector('.outline'),
    close: root.querySelector('.close'),
  };
}

test('선택 모드에서는 안내를 보여주고 커서를 올린 문단에 테두리를 표시한다', () => {
  const page = setup(async () => ({ ok: true, text: '' }));
  assert.equal(page.hint.hidden, false);
  assert.equal(page.outline.hidden, true);
  page.fire('target', 'mousemove');
  assert.equal(page.outline.hidden, false);
  page.fire('button', 'mousemove');
  assert.equal(page.outline.hidden, true);
});

test('문단을 클릭하면 보이는 텍스트만 번역해 말풍선에 표시하고 원문과 본문 DOM은 그대로 둔다', async () => {
  const page = setup(async () => ({ ok: true, text: '안녕 세상.' }));
  const before = page.window.document.body.innerHTML;
  const event = page.fire('target', 'click');
  await tick();

  assert.deepEqual(page.calls, ['Hello world.']);
  assert.equal(event.defaultPrevented, true);
  assert.equal(page.bubble.hidden, false);
  assert.equal(page.body.textContent, '안녕 세상.');
  assert.equal(page.window.document.body.innerHTML, before);
  assert.equal(
    page.window.document.getElementById('selective-translate-root').parentNode,
    page.window.document.documentElement,
  );
  assert.equal(page.hint.hidden, true, '클릭 후 선택 모드가 끝난다');
});

test('문단 안의 링크를 클릭해도 문단 전체를 번역한다', async () => {
  const page = setup(async () => ({ ok: true, text: '번역' }));
  page.window.document.querySelector('#target a').dispatchEvent(
    new page.window.MouseEvent('click', { bubbles: true, cancelable: true, composed: true }),
  );
  await tick();
  assert.deepEqual(page.calls, ['Hello world.']);
});

test('버튼과 코드 블록은 번역하지 않는다', async () => {
  const page = setup(async () => ({ ok: true, text: '번역' }));
  page.fire('button', 'click');
  page.fire('code', 'click');
  page.fire('inner-button', 'click');
  await tick();
  assert.deepEqual(page.calls, []);
  assert.equal(page.bubble.hidden, true);
  assert.equal(page.hint.hidden, false, '선택 모드는 유지된다');
});

test('미지원이면 원문을 그대로 두고 안내를 보여준다', async () => {
  const page = setup(async () => ({ ok: false, reason: 'unsupported' }));
  const before = page.window.document.body.innerHTML;
  page.fire('target', 'click');
  await tick();
  assert.match(page.body.textContent, /사용할 수 없습니다/);
  assert.match(page.body.textContent, /원문은 그대로/);
  assert.equal(page.body.dataset.kind, 'notice');
  assert.equal(page.window.document.body.innerHTML, before);
});

test('영어→한국어 쌍을 쓸 수 없거나 오류가 나면 안내를 보여준다', async () => {
  let page = setup(async () => ({ ok: false, reason: 'pair-unavailable' }));
  page.fire('target', 'click');
  await tick();
  assert.match(page.body.textContent, /영어 → 한국어 내장 번역을 사용할 수 없습니다/);

  page = setup(async () => ({ ok: false, reason: 'error', message: 'boom' }));
  page.fire('target', 'click');
  await tick();
  assert.match(page.body.textContent, /번역하지 못했습니다/);
  assert.match(page.body.textContent, /boom/);
});

test('언어 팩 다운로드 중에는 진행률을 알리고 끝나면 번역을 보여준다', async () => {
  let finish;
  const page = setup(async (text, { onStatus }) => {
    onStatus({ state: 'downloading', progress: 0.42 });
    await new Promise((resolve) => (finish = resolve));
    return { ok: true, text: '완료' };
  });
  page.fire('target', 'click');
  await tick();
  assert.match(page.body.textContent, /언어 팩을 내려받는 중/);
  assert.match(page.body.textContent, /42%/);
  finish();
  await tick();
  assert.equal(page.body.textContent, '완료');
});

test('Esc는 선택 모드를 취소하고, 그 뒤 클릭은 페이지 동작을 막지 않는다', async () => {
  const page = setup(async () => ({ ok: true, text: '번역' }));
  page.key('Escape');
  assert.equal(page.hint.hidden, true);
  const event = page.fire('target', 'click');
  await tick();
  assert.equal(event.defaultPrevented, false);
  assert.deepEqual(page.calls, []);
});

test('말풍선을 닫기 버튼으로 닫으면 늦게 온 결과는 무시한다', async () => {
  let finish;
  const page = setup(async () => {
    await new Promise((resolve) => (finish = resolve));
    return { ok: true, text: '늦은 결과' };
  });
  page.fire('target', 'click');
  await tick();
  page.close.dispatchEvent(new page.window.MouseEvent('click', { bubbles: true, composed: true }));
  assert.equal(page.bubble.hidden, true);
  finish();
  await tick();
  assert.equal(page.bubble.hidden, true);
  assert.notEqual(page.body.textContent, '늦은 결과');
});

test('다시 실행하면 선택 모드를 켜고 끈다', () => {
  const page = setup(async () => ({ ok: true, text: '' }));
  delete require.cache[require.resolve('../src/content.js')];
  require('../src/content.js');
  assert.equal(page.hint.hidden, true);
  delete require.cache[require.resolve('../src/content.js')];
  require('../src/content.js');
  assert.equal(page.hint.hidden, false);
});

test('선택 모드가 아닐 때 Esc는 열린 말풍선을 닫는다', async () => {
  const page = setup(async () => ({ ok: true, text: '번역' }));
  page.fire('target', 'click');
  await tick();
  assert.equal(page.bubble.hidden, false);
  page.key('Escape');
  assert.equal(page.bubble.hidden, true);
});

test('인라인 코드는 문장에 남기고 줄바꿈은 공백으로 잇는다', async () => {
  const page = setup(async () => ({ ok: true, text: '번역' }));
  page.fire('inline', 'click');
  await tick();
  assert.deepEqual(page.calls, ['Run npm install first. Then restart now']);
});

test('옆과 아래에 자리가 없으면 말풍선을 문단 위에 둔다', async () => {
  const page = setup(async () => ({ ok: true, text: '번역' }));
  const target = page.window.document.getElementById('target');
  target.getBoundingClientRect = () => ({ top: 700, bottom: 760, left: 0, right: 1024, width: 1024, height: 60 });
  Object.defineProperty(page.bubble, 'offsetHeight', { value: 100 });
  page.fire('target', 'click');
  await tick();
  assert.equal(page.bubble.style.top, `${700 - 12 - 100}px`);
});

test('옆에 뜬 말풍선이 뷰포트 아래로 잘리지 않게 올린다', async () => {
  const page = setup(async () => ({ ok: true, text: '번역' }));
  const target = page.window.document.getElementById('target');
  target.getBoundingClientRect = () => ({ top: 700, bottom: 760, left: 0, right: 300, width: 300, height: 60 });
  Object.defineProperty(page.bubble, 'offsetHeight', { value: 200 });
  page.fire('target', 'click');
  await tick();
  assert.equal(page.bubble.style.top, `${page.window.innerHeight - 200 - 8}px`);
});
