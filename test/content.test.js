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
    <p id="multi">Apples are <b>red</b> fruit. <span style="display:none">secret</span><button>Buy</button></p>
    <p id="second">They grow on trees.</p>
    <p id="korean">사과는 빨갛습니다.</p>
    <p id="japanese">りんごは赤いです。</p>
    <textarea id="field">Typed text here</textarea>
    <p id="rich">Please read the <b>important notice</b> and visit the <a href="https://example.com/help">help center</a> today.</p>
    <p id="form">Fill in the form and press <button>Submit order</button> to finish.</p>
    <div id="editor" contenteditable="plaintext-only">Draft comment text</div>
    <ul><li id="item-a">First item</li><li id="item-b">Second item</li></ul>
    <p id="boxless"><span style="display:contents">very important</span> words</p>
  </main>
</body></html>`;

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(translate, { supported = true, detect } = {}) {
  const dom = new JSDOM(PAGE, { url: 'https://example.com/' });
  const { window } = dom;
  globalThis.window = window;
  globalThis.document = window.document;
  delete globalThis.__selectiveTranslate;
  const calls = [];
  const pairs = [];
  globalThis.SelectiveTranslateEngine = {
    supported: () => supported,
    detect:
      detect ||
      (async (text) => (/[\uac00-\ud7af]/.test(text) ? 'ko' : /[\u3040-\u30ff]/.test(text) ? null : 'en')),
    translate: async (text, options) => {
      calls.push(text);
      pairs.push(`${options.source}>${options.target}`);
      return translate(text, options);
    },
  };
  delete require.cache[require.resolve('../src/content.js')];
  require('../src/content.js');
  globalThis.__selectiveTranslate.start();

  const root = window.document.getElementById('selective-translate-root').shadowRoot;
  const fire = (id, type) => {
    const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, composed: true });
    window.document.getElementById(id).dispatchEvent(event);
    return event;
  };
  const key = (name) =>
    window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true }));
  const mouse = (node, type, init = {}) =>
    node.dispatchEvent(new window.MouseEvent(type, { bubbles: true, cancelable: true, composed: true, ...init }));
  // 마우스 드래그: 선택을 만든 뒤 mousedown → (이동) → mouseup
  const drag = async (startNode, startOffset, endNode, endOffset, { move = 40, detail = 1 } = {}) => {
    const element = startNode.nodeType === 1 ? startNode : startNode.parentElement;
    mouse(element, 'mousedown', { clientX: 10, clientY: 10 });
    const range = window.document.createRange();
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    mouse(element, 'mouseup', { clientX: 10 + move, clientY: 10, detail });
    await tick();
    await tick();
  };
  return {
    window,
    calls,
    pairs,
    mouse,
    drag,
    api: globalThis.__selectiveTranslate,
    byId: (id) => window.document.getElementById(id),
    title: root.querySelector('.title'),
    foot: root.querySelector('.foot'),
    action: root.querySelector('.action'),
    fire,
    key,
    bubble: root.querySelector('.bubble'),
    body: root.querySelector('.body'),
    hint: root.querySelector('.hint'),
    outline: root.querySelector('.outline'),
    close: root.querySelector('.close'),
    grip: root.querySelector('.grip'),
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

test('다시 주입돼도 중복 실행하지 않고 선택 모드를 바꾸지 않는다', () => {
  const page = setup(async () => ({ ok: true, text: '' }));
  const api = globalThis.__selectiveTranslate;
  delete require.cache[require.resolve('../src/content.js')];
  require('../src/content.js');
  assert.equal(globalThis.__selectiveTranslate, api);
  assert.equal(page.hint.hidden, false);
  assert.equal(page.window.document.querySelectorAll('#selective-translate-root').length, 1);
});

test('선택 모드가 아닐 때 Esc는 열린 말풍선을 닫는다', async () => {
  const page = setup(async () => ({ ok: true, text: '번역' }));
  page.fire('target', 'click');
  await tick();
  assert.equal(page.bubble.hidden, false);
  page.key('Escape');
  assert.equal(page.bubble.hidden, true);
});

test('인라인 코드는 문장에 남기고, 줄바꿈(<br>)은 줄마다 따로 번역해 말풍선에서도 줄을 바꾼다', async () => {
  const page = setup(async (text) => ({ ok: true, text: `ko(${text})` }));
  const before = page.window.document.body.innerHTML;
  page.fire('inline', 'click');
  await tick();
  await tick();
  assert.deepEqual(page.calls, ['Run npm install first.', 'Then restart now']);
  assert.equal(page.body.innerHTML, '<div class="para" data-role="plain">ko(Run npm install first.)<br>ko(Then restart now)</div>');
  await clickAction(page);
  const inline = page.byId('inline');
  assert.equal(inline.querySelectorAll('br').length, 2);
  const [firstLine, secondLine] = inline.innerHTML.split('<br>');
  assert.equal(firstLine.replace(/<[^>]+>/g, ''), 'ko(Run npm install first.)');
  assert.match(secondLine, /^ko\(Then re/);
  await clickAction(page);
  assert.equal(page.window.document.body.innerHTML, before);
});

test('말풍선은 문단을 나누고 제목과 목록 항목을 구분해 보여준다', async () => {
  const page = idle(async (text) => ({ ok: true, text: `ko(${text})` }));
  await page.drag(page.byId('title').firstChild, 0, page.byId('target').firstChild, 5);
  assert.deepEqual(
    [...page.body.children].map((para) => [para.dataset.role, para.textContent]),
    [
      ['heading', 'ko(Release notes)'],
      ['plain', 'ko(Hello)'],
    ],
  );
  await page.drag(page.byId('item-a').firstChild, 0, page.byId('item-b').firstChild, 11);
  assert.deepEqual(
    [...page.body.children].map((para) => [para.dataset.role, para.textContent]),
    [
      ['item', 'ko(First item)'],
      ['item', 'ko(Second item)'],
    ],
  );
  await clickAction(page);
  assert.deepEqual(
    [...page.body.children].map((para) => [para.dataset.role, para.textContent]),
    [
      ['item', 'First item'],
      ['item', 'Second item'],
    ],
  );
});

// 가짜 레이아웃: 말풍선 너비는 글 길이에 맞춘 값(natural)과 max-width 중 작은 쪽
function fakeWidth(page, natural) {
  Object.defineProperty(page.bubble, 'offsetWidth', {
    configurable: true,
    get: () => {
      if (page.bubble.style.width) return parseFloat(page.bubble.style.width);
      const max = parseFloat(page.bubble.style.maxWidth);
      return Number.isFinite(max) ? Math.min(natural, max) : natural;
    },
  });
}

test('말풍선 너비는 글 길이를 따르고, 옆자리가 좁으면 줄여서 옆에 두거나 아래에 둔다', async () => {
  const page = setup(async () => ({ ok: true, text: '번역' }));
  const target = page.byId('target');
  const at = (left, right) => {
    target.getBoundingClientRect = () => ({ top: 100, bottom: 160, left, right, width: right - left, height: 60 });
    page.window.dispatchEvent(new page.window.Event('resize'));
  };
  page.fire('target', 'click');
  await tick();

  fakeWidth(page, 180);
  at(0, 800);
  assert.equal(page.bubble.style.left, '812px');
  assert.equal(page.bubble.style.maxWidth, '560px');

  fakeWidth(page, 2000);
  at(0, 300);
  assert.equal(page.bubble.style.left, '312px');
  assert.equal(page.bubble.style.maxWidth, '560px');

  at(0, 600);
  assert.equal(page.bubble.style.left, '612px');
  assert.equal(page.bubble.style.maxWidth, `${1024 - 600 - 12 - 8}px`);

  at(600, 1000);
  assert.equal(page.bubble.style.maxWidth, '560px');
  assert.equal(page.bubble.style.left, `${600 - 12 - 560}px`);

  at(200, 900);
  assert.equal(page.bubble.style.top, `${160 + 12}px`);
  assert.equal(page.bubble.style.left, '200px');
});

test('말풍선이 아래·위에 다 들어가지 않으면 원문을 덮지 않게 높이를 줄인다', async () => {
  const page = setup(async () => ({ ok: true, text: '번역' }));
  const target = page.byId('target');
  target.getBoundingClientRect = () => ({ top: 100, bottom: 500, left: 0, right: 1024, width: 1024, height: 400 });
  Object.defineProperty(page.bubble, 'offsetHeight', {
    get: () => Math.min(450, parseFloat(page.bubble.style.maxHeight) || Infinity),
  });
  page.fire('target', 'click');
  await tick();
  assert.equal(page.bubble.style.maxHeight, `${768 - 500 - 12 - 8}px`);
  assert.equal(page.bubble.style.top, `${500 + 12}px`);
});

test('모서리를 끌면 말풍선 크기가 바뀌어 저장되고, 더블클릭하면 자동 크기로 돌아간다', async () => {
  const stored = {};
  const listeners = [];
  globalThis.chrome = {
    runtime: { id: 'test', onMessage: { addListener() {} } },
    storage: {
      local: {
        get: async () => ({ ...stored }),
        set: (values) => Object.assign(stored, values),
        remove: (key) => delete stored[key],
      },
      onChanged: { addListener: (listener) => listeners.push(listener) },
    },
  };
  try {
    const page = setup(async () => ({ ok: true, text: '번역' }));
    await tick();
    const target = page.byId('target');
    target.getBoundingClientRect = () => ({ top: 100, bottom: 160, left: 0, right: 300, width: 300, height: 60 });
    fakeWidth(page, 200);
    Object.defineProperty(page.bubble, 'offsetHeight', {
      get: () => parseFloat(page.bubble.style.height) || 100,
    });
    page.bubble.getBoundingClientRect = () => ({ left: 312, top: 100 });
    page.fire('target', 'click');
    await tick();
    const before = page.window.document.body.innerHTML;

    page.mouse(page.grip, 'mousedown', { clientX: 500, clientY: 200 });
    page.mouse(page.byId('second'), 'mousemove', { clientX: 620, clientY: 350 });
    page.mouse(page.byId('second'), 'mouseup', { clientX: 620, clientY: 350 });
    page.mouse(page.byId('second'), 'click', { clientX: 620, clientY: 350 });
    await tick();
    assert.equal(page.bubble.style.width, '320px');
    assert.equal(page.bubble.style.height, '250px');
    assert.deepEqual(stored.bubbleSize, { width: 320, height: 250 });
    assert.equal(page.bubble.hidden, false);
    assert.equal(page.window.document.body.innerHTML, before);

    // 다음 말풍선에도 같은 크기를 쓴다.
    page.close.click();
    page.api.start();
    page.fire('second', 'click');
    await tick();
    assert.equal(page.bubble.style.width, '320px');
    assert.equal(page.bubble.style.height, '250px');

    // 너무 작게 끌면 최소 크기에서 멈춘다.
    page.mouse(page.grip, 'mousedown', { clientX: 500, clientY: 200 });
    page.mouse(page.byId('second'), 'mousemove', { clientX: 0, clientY: 0 });
    page.mouse(page.byId('second'), 'mouseup', { clientX: 0, clientY: 0 });
    await tick();
    assert.deepEqual(stored.bubbleSize, { width: 160, height: 130 });

    // 저장 알림이 같은 크기로 돌아와도 말풍선을 옮기지 않는다.
    const left = page.bubble.style.left;
    target.getBoundingClientRect = () => ({ top: 100, bottom: 160, left: 0, right: 500, width: 500, height: 60 });
    listeners.forEach((listener) => listener({ bubbleSize: { newValue: { width: 160, height: 130 } } }, 'local'));
    assert.equal(page.bubble.style.left, left);

    page.mouse(page.grip, 'dblclick');
    assert.equal(page.bubble.style.width, '');
    assert.equal(page.bubble.style.height, '');
    assert.equal('bubbleSize' in stored, false);

    // 다른 탭에서 바꾼 크기도 반영한다.
    listeners.forEach((listener) => listener({ bubbleSize: { newValue: { width: 400, height: 300 } } }, 'local'));
    assert.equal(page.bubble.style.width, '400px');
  } finally {
    delete globalThis.chrome;
  }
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

// ---- 드래그 번역 · 언어 감지 · 원문 교체 ----

function idle(translate, options) {
  const page = setup(translate, options);
  page.api.stop();
  return page;
}
const clickAction = async (page) => {
  page.action.dispatchEvent(new page.window.MouseEvent('click', { bubbles: true, composed: true }));
  for (let i = 0; i < 5; i += 1) await tick();
};

// 사전에 있는 문장은 그 번역을, 없으면 ko(원문)을 돌려주는 가짜 번역기
const dictionary = (entries) => async (text) => ({ ok: true, text: entries[text] || `ko(${text})` });

test('주입만으로는 선택 모드가 켜지지 않는다', () => {
  const dom = new JSDOM(PAGE, { url: 'https://example.com/' });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  delete globalThis.__selectiveTranslate;
  delete require.cache[require.resolve('../src/content.js')];
  require('../src/content.js');
  assert.equal(dom.window.document.getElementById('selective-translate-root'), null);
});

test('드래그한 부분만 공백을 정리해 번역하고 페이지는 그대로 둔다', async () => {
  const page = idle(async () => ({ ok: true, text: '빨간 과일' }));
  const before = page.window.document.body.innerHTML;
  const p = page.byId('multi');
  await page.drag(p.firstChild, 7, p.childNodes[2], 6);
  assert.deepEqual(page.calls, ['are red fruit']);
  assert.deepEqual(page.pairs, ['en>ko']);
  assert.equal(page.bubble.hidden, false);
  assert.equal(page.body.textContent, '빨간 과일');
  assert.equal(page.title.textContent, '번역 · 영어 → 한국어');
  assert.equal(page.window.document.body.innerHTML, before);
  assert.equal(page.window.getSelection().toString().length > 0, true, '선택은 유지된다');
});

test('여러 문단에 걸친 드래그는 문단마다 따로 번역하고 버튼·숨김 텍스트를 뺀다', async () => {
  const page = idle(async (text) => ({ ok: true, text: `ko(${text})` }));
  await page.drag(page.byId('multi').firstChild, 0, page.byId('second').firstChild, 9);
  assert.deepEqual(page.calls, ['Apples are red fruit.', 'They grow']);
  assert.deepEqual(
    [...page.body.children].map((para) => para.textContent),
    ['ko(Apples are red fruit.)', 'ko(They grow)'],
  );
});

test('더블클릭 선택도 번역하고, 이동 없는 단순 클릭·키보드 선택은 번역하지 않는다', async () => {
  const page = idle(async () => ({ ok: true, text: '번역' }));
  const text = page.byId('second').firstChild;
  await page.drag(text, 0, text, 4, { move: 0, detail: 1 });
  assert.deepEqual(page.calls, []);
  await page.drag(text, 0, text, 4, { move: 0, detail: 2 });
  assert.deepEqual(page.calls, ['They']);

  page.api.closeBubble();
  page.window.document.dispatchEvent(new page.window.KeyboardEvent('keyup', { key: 'ArrowRight', shiftKey: true }));
  await tick();
  assert.equal(page.calls.length, 1);
});

test('입력창·코드 블록·한 글자·너무 긴 선택은 번역하지 않는다', async () => {
  const page = idle(async () => ({ ok: true, text: '번역' }));
  const field = page.byId('field');
  await page.drag(field.firstChild, 0, field.firstChild, 5);
  const code = page.byId('code').firstChild;
  await page.drag(code, 0, code, 5);
  const text = page.byId('second').firstChild;
  await page.drag(text, 0, text, 1);
  text.nodeValue = 'word '.repeat(1001);
  await page.drag(text, 0, text, text.nodeValue.length);
  assert.deepEqual(page.calls, []);
  assert.equal(page.bubble.hidden, true);
});

test('한국어는 영어로 번역하고, 영·한이 아닌 드래그는 조용히 넘어간다', async () => {
  const page = idle(async () => ({ ok: true, text: 'Apples are red.' }));
  const korean = page.byId('korean').firstChild;
  await page.drag(korean, 0, korean, korean.nodeValue.length);
  assert.deepEqual(page.pairs, ['ko>en']);
  assert.equal(page.title.textContent, '번역 · 한국어 → 영어');

  page.api.closeBubble();
  const japanese = page.byId('japanese').firstChild;
  await page.drag(japanese, 0, japanese, japanese.nodeValue.length);
  assert.equal(page.calls.length, 1);
  assert.equal(page.bubble.hidden, true);
});

test('문단 선택 모드도 방향을 감지하고, 영·한이 아니면 안내한다', async () => {
  let page = setup(async () => ({ ok: true, text: 'Apples are red.' }));
  page.fire('korean', 'click');
  await tick();
  assert.deepEqual(page.pairs, ['ko>en']);

  page = setup(async () => ({ ok: true, text: '번역' }));
  page.fire('japanese', 'click');
  await tick();
  assert.deepEqual(page.calls, []);
  assert.match(page.body.textContent, /영어와 한국어 텍스트만/);
  assert.equal(page.foot.hidden, true);
});

test('내장 번역이 없는 페이지에서 드래그 안내는 한 번만 보여준다', async () => {
  const page = idle(async () => ({ ok: true, text: '번역' }), { supported: false });
  const text = page.byId('second').firstChild;
  await page.drag(text, 0, text, 4);
  assert.match(page.body.textContent, /사용할 수 없습니다/);
  assert.equal(page.foot.hidden, true);
  page.api.closeBubble();
  await page.drag(text, 5, text, 9);
  assert.equal(page.bubble.hidden, true);
  assert.deepEqual(page.calls, []);
});

test('드래그 번역을 끄면 떠 있던 말풍선을 닫고 반응하지 않으며, 문단 선택은 계속 된다', async () => {
  const page = idle(async () => ({ ok: true, text: '번역' }));
  const text = page.byId('second').firstChild;
  await page.drag(text, 0, text, 4);
  assert.equal(page.bubble.hidden, false);
  page.api.setDragEnabled(false);
  assert.equal(page.bubble.hidden, true);
  await page.drag(text, 0, text, 9);
  assert.equal(page.calls.length, 1);

  page.api.start();
  page.fire('second', 'click');
  await tick();
  assert.equal(page.calls.length, 2);
  page.api.setDragEnabled(true);
  await page.drag(text, 0, text, 9);
  assert.equal(page.calls.length, 3);
});

test('문단 선택 모드 중에는 드래그 번역을 하지 않는다', async () => {
  const page = setup(async () => ({ ok: true, text: '번역' }));
  const text = page.byId('second').firstChild;
  await page.drag(text, 0, text, 4);
  assert.deepEqual(page.calls, []);
});

test('새 드래그는 이전 말풍선을 대체하고 늦게 온 이전 결과를 무시한다', async () => {
  const pending = [];
  const page = idle((text) => new Promise((resolve) => pending.push(() => resolve({ ok: true, text: `ko:${text}` }))));
  const text = page.byId('second').firstChild;
  await page.drag(text, 0, text, 4);
  await page.drag(text, 5, text, 9);
  pending[1]();
  await tick();
  pending[0]();
  await tick();
  assert.equal(page.body.textContent, 'ko:grow');
});

test('말풍선 밖을 누르면 닫히고, 말풍선 안을 누르면 닫히지 않는다', async () => {
  const page = idle(async () => ({ ok: true, text: '번역' }));
  const text = page.byId('second').firstChild;
  await page.drag(text, 0, text, 4);
  page.mouse(page.body, 'mousedown');
  assert.equal(page.bubble.hidden, false);
  page.mouse(page.byId('title'), 'mousedown');
  assert.equal(page.bubble.hidden, true);
});

test('드래그 원문 교체는 글자만 바꾸고 굵은 글씨를 유지하며, 되돌리면 페이지가 교체 전과 같다', async () => {
  const page = idle(dictionary({ 'are red fruit': '는 빨간 과일이다', red: '빨간' }));
  const body = page.window.document.body;
  const before = body.innerHTML;
  const p = page.byId('multi');
  await page.drag(p.firstChild, 7, p.childNodes[2], 6);
  assert.equal(page.action.textContent, '원문 교체');
  assert.equal(body.innerHTML, before, '버튼을 누르기 전에는 그대로');

  await clickAction(page);
  assert.equal(p.firstChild.nodeValue, 'Apples 는 ');
  assert.equal(p.querySelector('b').textContent, '빨간');
  assert.equal(p.childNodes[2].nodeValue, ' 과일이다. ');
  assert.equal(p.querySelector('button').textContent, 'Buy');
  assert.equal(p.querySelector('span').textContent, 'secret');
  assert.equal(page.action.textContent, '원문으로 되돌리기');
  assert.equal(page.body.textContent, 'are red fruit');
  assert.equal(page.title.textContent, '원문 · 영어');

  await clickAction(page);
  assert.equal(body.innerHTML, before);
  assert.equal(page.action.textContent, '원문 교체');
  assert.equal(page.body.textContent, '는 빨간 과일이다');
});

test('문단 원문 교체는 버튼·숨김 텍스트를 남기고 되돌릴 수 있다', async () => {
  const page = setup(dictionary({ 'Apples are red fruit.': '사과는 빨간 과일이다.', red: '빨간' }));
  const body = page.window.document.body;
  const before = body.innerHTML;
  page.fire('multi', 'click');
  await tick();
  await clickAction(page);
  const p = page.byId('multi');
  assert.equal(p.textContent, '사과는 빨간 과일이다. secretBuy');
  assert.equal(p.querySelector('b').textContent, '빨간');
  assert.equal(p.children.length, 3);
  await clickAction(page);
  assert.equal(body.innerHTML, before);
});

test('교체해도 굵은 글씨와 링크에 해당 번역이 들어가 서식이 유지된다', async () => {
  const page = setup(
    dictionary({
      'Please read the important notice and visit the help center today.':
        '오늘 중요한 공지를 읽고 도움말 센터를 방문하세요.',
      'important notice': '중요한 공지',
      'help center': '도움말 센터',
    }),
  );
  const before = page.window.document.body.innerHTML;
  page.fire('rich', 'click');
  await tick();
  await clickAction(page);
  const p = page.byId('rich');
  assert.equal(
    p.innerHTML,
    '오늘 <b>중요한 공지</b>를 읽고 <a href="https://example.com/help">도움말 센터</a>를 방문하세요.',
  );
  await clickAction(page);
  assert.equal(page.window.document.body.innerHTML, before);
});

test('서식 조각의 번역을 문장 안에서 찾지 못하면 서식 대신 문장 번역을 넣는다', async () => {
  const page = setup(
    dictionary({
      'Please read the important notice and visit the help center today.':
        '오늘 중요한 공지를 읽고 도움말 센터를 방문하세요.',
      'important notice': '중대 공고',
      'help center': '도움말 센터',
    }),
  );
  const before = page.window.document.body.innerHTML;
  page.fire('rich', 'click');
  await tick();
  assert.equal(page.body.textContent, '오늘 중요한 공지를 읽고 도움말 센터를 방문하세요.');
  await clickAction(page);
  assert.equal(
    page.byId('rich').innerHTML,
    '오늘 중요한 공지를 읽고 도움말 센터를 방문하세요.<b></b><a href="https://example.com/help"></a>',
  );
  await clickAction(page);
  assert.equal(page.window.document.body.innerHTML, before);
});

test('서식 조각의 번역이 문장 안에 두 번 나오면 엉뚱한 곳에 서식을 넣지 않고 문장 번역을 넣는다', async () => {
  const page = setup(
    dictionary({
      'Please read the important notice and visit the help center today.':
        '중요한 공지를 읽고 도움말 센터 안내에 따라 도움말 센터를 방문하세요.',
      'important notice': '중요한 공지',
      'help center': '도움말 센터',
    }),
  );
  page.fire('rich', 'click');
  await tick();
  await clickAction(page);
  assert.equal(
    page.byId('rich').innerHTML,
    '중요한 공지를 읽고 도움말 센터 안내에 따라 도움말 센터를 방문하세요.<b></b><a href="https://example.com/help"></a>',
  );
});

test('서식 조각의 번역이 문장 번역과 조금 달라도 겹치는 부분에 서식을 넣는다', async () => {
  const page = setup(
    dictionary({
      'Please read the important notice and visit the help center today.':
        '오늘 중요한 공지 사항을 읽고 도움말 센터를 방문하십시오.',
      'important notice': '중요한 공지',
      'help center': '우리의 도움말 센터',
    }),
  );
  page.fire('rich', 'click');
  await tick();
  await clickAction(page);
  assert.equal(
    page.byId('rich').innerHTML,
    '오늘 <b>중요한 공지</b> 사항을 읽고 <a href="https://example.com/help">도움말 센터</a>를 방문하십시오.',
  );
});

test('여러 노드를 교체한 뒤 페이지가 일부만 바꿨으면 나머지는 원문으로 되돌린다', async () => {
  const page = idle(dictionary({ 'are red fruit': '는 빨간 과일이다', red: '빨간' }));
  const p = page.byId('multi');
  await page.drag(p.firstChild, 7, p.childNodes[2], 6);
  await clickAction(page);
  p.querySelector('b').firstChild.nodeValue = 'green';
  await clickAction(page);
  assert.match(page.body.textContent, /되돌릴 수 없습니다/);
  assert.equal(p.firstChild.nodeValue, 'Apples are ');
  assert.equal(p.querySelector('b').textContent, 'green');
  assert.equal(p.childNodes[2].nodeValue, ' fruit. ');
});

test('겹치는 부분이 다른 낱말의 중간이면 서식 자리로 쓰지 않는다', async () => {
  const sentence = 'Please read the important notice and visit the help center today.';
  for (const whole of ['오늘 덜중요한 일을 읽고 도움말 센터를 방문하세요.', '공지중요한 것을 읽고 도움말 센터를 방문하세요.']) {
    const page = setup(
      dictionary({ [sentence]: whole, 'important notice': '중요한 공지', 'help center': '도움말 센터' }),
    );
    page.fire('rich', 'click');
    await tick();
    await clickAction(page);
    assert.equal(page.byId('rich').querySelector('b').textContent, '', whole);
    assert.equal(page.byId('rich').textContent, whole);
  }
});

test('선택이 링크에서 끝나면 남는 번역 글자를 링크에 붙여 문장을 유지한다', async () => {
  const page = idle(
    dictionary({
      'read the important notice and visit the help center': '중요한 공지를 읽고 도움말 센터를 방문하십시오.',
      'important notice': '중요한 공지',
      'help center': '도움말 센터',
    }),
  );
  const p = page.byId('rich');
  const before = p.innerHTML;
  await page.drag(p.firstChild, 7, p.querySelector('a').firstChild, 11);
  await clickAction(page);
  assert.equal(
    p.innerHTML,
    'Please <b>중요한 공지</b>를 읽고 <a href="https://example.com/help">도움말 센터를 방문하십시오.</a> today.',
  );
  await clickAction(page);
  assert.equal(p.innerHTML, before);
});

test('링크 글자가 문단에서 가장 길어도 링크에 그 번역이 들어간다', async () => {
  const page = idle(
    dictionary({
      'See the complete installation guide now.': '전체 설치 안내서를 지금 보세요.',
      'the complete installation guide': '전체 설치 안내서',
    }),
  );
  const p = page.window.document.createElement('p');
  p.innerHTML = 'See <a href="/g">the complete installation guide</a> now.';
  page.window.document.body.appendChild(p);
  await page.drag(p.firstChild, 0, p.lastChild, 5);
  await clickAction(page);
  assert.equal(p.innerHTML, '<a href="/g">전체 설치 안내서</a>를 지금 보세요.');
});

test('영어 번역문에서 부분 일치가 다른 낱말의 앞부분이면 서식 자리로 쓰지 않는다', async () => {
  const page = idle(
    dictionary({ '우리는 해가 뜨기 전에 도착했습니다.': 'We arrived before sunrise.', 해: 'Year' }),
    { detected: 'ko' },
  );
  const p = page.window.document.createElement('p');
  p.innerHTML = '우리는 <b>해</b>가 뜨기 전에 도착했습니다.';
  page.window.document.body.appendChild(p);
  await page.drag(p.firstChild, 0, p.lastChild, p.lastChild.nodeValue.length);
  await clickAction(page);
  assert.equal(p.innerHTML, 'We arrived before sunrise.<b></b>');
});

test('문장 중간의 버튼 글자는 문맥으로만 번역하고 버튼 자체는 바꾸지 않는다', async () => {
  const page = setup(
    dictionary({
      'Fill in the form and press Submit order to finish.': '양식을 작성하고 주문 제출을 눌러 완료하세요.',
      'Submit order': '주문 제출',
    }),
  );
  const before = page.window.document.body.innerHTML;
  page.fire('form', 'click');
  await tick();
  assert.equal(page.calls[0], 'Fill in the form and press Submit order to finish.');
  assert.equal(page.body.textContent, '양식을 작성하고 주문 제출을 눌러 완료하세요.');
  await clickAction(page);
  assert.equal(
    page.byId('form').innerHTML,
    '양식을 작성하고 <button>Submit order</button>을 눌러 완료하세요.',
  );
  await clickAction(page);
  assert.equal(page.window.document.body.innerHTML, before);
});

test('버튼 자리를 찾지 못하면 문장 번역을 버튼 앞에 넣고 버튼과 띄운다', async () => {
  const page = setup(
    dictionary({
      'Fill in the form and press Submit order to finish.': '양식을 작성하고 주문 제출을 눌러 완료하세요.',
      'Submit order': '주문을 제출',
    }),
  );
  const before = page.window.document.body.innerHTML;
  page.fire('form', 'click');
  await tick();
  await clickAction(page);
  assert.equal(
    page.byId('form').innerHTML,
    '양식을 작성하고 주문 제출을 눌러 완료하세요. <button>Submit order</button>',
  );
  await clickAction(page);
  assert.equal(page.window.document.body.innerHTML, before);
});

test('여러 문단을 교체하면 번역문이 각 문단에 들어가고 모두 되돌릴 수 있다', async () => {
  const page = idle(async (text) => ({ ok: true, text: `ko(${text})` }));
  const body = page.window.document.body;
  const before = body.innerHTML;
  await page.drag(page.byId('multi').firstChild, 0, page.byId('second').firstChild, 9);
  await clickAction(page);
  assert.equal(page.byId('multi').firstChild.nodeValue, 'ko(Apples are red fruit.)');
  assert.equal(page.byId('multi').querySelector('b').textContent, '');
  assert.equal(page.byId('second').textContent, 'ko(They grow) on trees.');
  await clickAction(page);
  assert.equal(body.innerHTML, before);
});

// jsdom에는 Range 좌표가 없어, 교체된 글자 위 클릭을 좌표로 흉내 낸다.
function stubRects(page, hit) {
  page.window.Range.prototype.getClientRects = function () {
    const y = hit[this.startContainer.nodeValue];
    return y === undefined ? [] : [{ left: 0, right: 50, top: y, bottom: y + 10 }];
  };
}

const clickAt = async (page, node, y, init = {}) => {
  page.mouse(node, 'mousedown', { clientX: 5, clientY: y });
  page.mouse(node, 'mouseup', { clientX: 5, clientY: y, detail: 1 });
  const event = new page.window.MouseEvent('click', {
    bubbles: true, cancelable: true, composed: true, clientX: 5, clientY: y, detail: 1, ...init,
  });
  node.dispatchEvent(event);
  await tick();
  return event;
};

test('두 곳을 교체한 뒤 각각 클릭해 되돌릴 수 있다', async () => {
  const page = idle(async (text) => ({ ok: true, text: `ko(${text})` }));
  const body = page.window.document.body;
  const before = body.innerHTML;
  const first = page.byId('second').firstChild;
  const second = page.byId('title').firstChild;
  await page.drag(first, 0, first, 4);
  await clickAction(page);
  await page.drag(second, 0, second, 7);
  await clickAction(page);
  assert.equal(first.nodeValue, 'ko(They) grow on trees.');
  assert.equal(second.nodeValue, 'ko(Release) notes');

  stubRects(page, { [first.nodeValue]: 100, [second.nodeValue]: 200 });
  await clickAt(page, body, 300);
  assert.equal(page.bubble.hidden, true, '교체되지 않은 곳 클릭은 반응 없음');
  await clickAt(page, body, 105);
  assert.equal(page.action.textContent, '원문으로 되돌리기');
  assert.equal(page.body.textContent, 'They');
  await clickAction(page);
  assert.equal(first.nodeValue, 'They grow on trees.');
  await clickAt(page, body, 205);
  await clickAction(page);
  assert.equal(body.innerHTML, before);
});

test('링크 안의 교체된 글자를 클릭하면 이동하지 않고 되돌리기를 열며, Ctrl 클릭은 막지 않는다', async () => {
  const page = idle(async (text) => ({ ok: true, text: `ko(${text})` }));
  const link = page.byId('link');
  await page.drag(link.firstChild, 0, link.firstChild, 9);
  await clickAction(page);
  assert.equal(link.textContent, 'ko(Next page)');
  page.mouse(page.byId('title'), 'mousedown');
  assert.equal(page.bubble.hidden, true);

  stubRects(page, { [link.firstChild.nodeValue]: 100 });
  const modified = await clickAt(page, link, 105, { ctrlKey: true });
  assert.equal(modified.defaultPrevented, false);
  assert.equal(page.bubble.hidden, true);
  const plain = await clickAt(page, link, 105);
  assert.equal(plain.defaultPrevented, true);
  assert.equal(page.action.textContent, '원문으로 되돌리기');
  await clickAction(page);
  assert.equal(link.textContent, 'Next page');
});

test('번역 뒤 페이지 글자가 바뀌었으면 교체하지 않고 안내한다', async () => {
  const page = idle(async () => ({ ok: true, text: '번역' }));
  const text = page.byId('second').firstChild;
  await page.drag(text, 0, text, 4);
  text.nodeValue = 'Changed by the page.';
  await clickAction(page);
  assert.equal(text.nodeValue, 'Changed by the page.');
  assert.match(page.body.textContent, /페이지 내용이 바뀌어/);
});

test('교체 뒤 페이지가 그 글자를 바꿨으면 되돌리기로 덮어쓰지 않고 안내한다', async () => {
  const page = idle(async () => ({ ok: true, text: '번역' }));
  const text = page.byId('second').firstChild;
  await page.drag(text, 0, text, 4);
  await clickAction(page);
  assert.equal(text.nodeValue, '번역 grow on trees.');
  text.nodeValue = 'Order has shipped.';
  await clickAction(page);
  assert.equal(text.nodeValue, 'Order has shipped.');
  assert.match(page.body.textContent, /되돌릴 수 없습니다/);

  // 기록이 지워져 새 글자를 다시 번역·교체할 수 있고, 클릭도 가로채지 않는다.
  stubRects(page, { [text.nodeValue]: 100 });
  const click = await clickAt(page, page.byId('second'), 105);
  assert.equal(click.defaultPrevented, false);
  await page.drag(text, 0, text, 5);
  await clickAction(page);
  assert.equal(text.nodeValue, '번역 has shipped.');
});

test('교체한 글자가 잠시 페이지에서 떼어졌다 돌아오면 다시 되돌릴 수 있다', async () => {
  const page = idle(async () => ({ ok: true, text: '번역' }));
  const p = page.byId('second');
  const text = p.firstChild;
  const before = p.innerHTML;
  await page.drag(text, 0, text, 4);
  await clickAction(page);
  p.removeChild(text);
  await clickAction(page);
  assert.match(page.body.textContent, /페이지에 없어/);
  p.appendChild(text);
  await clickAction(page);
  assert.equal(p.innerHTML, before);
});

test('같은 글자의 링크가 두 개면 번역문의 두 자리에 차례로 넣는다', async () => {
  const page = idle(
    dictionary({ 'Open docs or docs here.': '문서 또는 문서를 여세요.', docs: '문서' }),
  );
  const p = page.window.document.createElement('p');
  p.innerHTML = 'Open <a href="/a">docs</a> or <a href="/b">docs</a> here.';
  page.window.document.body.appendChild(p);
  await page.drag(p.firstChild, 0, p.lastChild, 6);
  await clickAction(page);
  assert.equal(p.innerHTML, '<a href="/a">문서</a> 또는 <a href="/b">문서</a>를 여세요.');
});

test('교체된 글자를 덮고 있는 다른 요소의 클릭은 가로채지 않는다', async () => {
  const page = idle(async () => ({ ok: true, text: '번역' }));
  const text = page.byId('second').firstChild;
  await page.drag(text, 0, text, 4);
  await clickAction(page);
  page.mouse(page.byId('title'), 'mousedown');
  stubRects(page, { [text.nodeValue]: 100 });
  const covered = await clickAt(page, page.byId('button'), 105);
  assert.equal(covered.defaultPrevented, false);
  assert.equal(page.bubble.hidden, true);
});

test('교체 버튼을 연달아 눌러도 한 번만 교체한다', async () => {
  const page = idle(async () => ({ ok: true, text: '번역' }));
  const p = page.byId('multi');
  await page.drag(p.firstChild, 7, p.childNodes[2], 6);
  const click = () =>
    page.action.dispatchEvent(new page.window.MouseEvent('click', { bubbles: true, composed: true }));
  click();
  click();
  for (let i = 0; i < 5; i += 1) await tick();
  assert.equal(page.action.textContent, '원문으로 되돌리기');
});

test('plaintext-only 편집 영역 안의 선택과 그 글자는 번역하지 않는다', async () => {
  const page = idle(async () => ({ ok: true, text: '번역' }));
  const draft = page.byId('editor').firstChild;
  await page.drag(draft, 0, draft, 5);
  assert.deepEqual(page.calls, []);
  await page.drag(page.byId('form').lastChild, 0, page.byId('boxless').lastChild, 6);
  assert.equal(page.calls.some((text) => /Draft/.test(text)), false);
  assert.equal(page.calls.length > 0, true);
});

test('display: contents 요소 안의 보이는 글자도 번역한다', async () => {
  const page = idle(async () => ({ ok: true, text: '번역' }));
  page.window.Element.prototype.checkVisibility = function () {
    const display = page.window.getComputedStyle(this).display;
    return display !== 'contents' && display !== 'none';
  };
  const inner = page.byId('boxless').firstChild.firstChild;
  await page.drag(inner, 0, inner, 14);
  assert.deepEqual(page.calls, ['very important']);
  delete page.window.Element.prototype.checkVisibility;
});

test('문단 선택 모드에서 문단 안을 드래그해도 그 문단을 번역하지 않는다', async () => {
  const page = setup(async () => ({ ok: true, text: '번역' }));
  const p = page.byId('second');
  page.mouse(p, 'mousedown', { clientX: 10, clientY: 10 });
  page.mouse(p, 'mouseup', { clientX: 60, clientY: 10 });
  page.fire('second', 'click');
  await tick();
  assert.deepEqual(page.calls, []);
  assert.equal(page.hint.hidden, false, '선택 모드는 유지된다');

  page.mouse(p, 'mousedown', { clientX: 10, clientY: 10 });
  page.mouse(p, 'mouseup', { clientX: 10, clientY: 10 });
  page.fire('second', 'click');
  await tick();
  assert.deepEqual(page.calls, ['They grow on trees.']);
});

test('연달아 놓인 <br>의 빈 줄을 말풍선에서도 유지한다', async () => {
  const page = setup(async (text) => ({ ok: true, text: `ko(${text})` }));
  page.byId('target').innerHTML = 'First line<br>\n<br>Second line';
  page.fire('target', 'click');
  await tick();
  assert.equal(
    page.body.innerHTML,
    '<div class="para" data-role="plain">ko(First line)<br><br>ko(Second line)</div>',
  );
});

test('쿼크 모드처럼 문서 높이가 창보다 커도 말풍선을 창 안에 둔다', async () => {
  const page = setup(async () => ({ ok: true, text: '번역' }));
  Object.defineProperty(page.window.document.documentElement, 'clientHeight', { value: 5000 });
  const target = page.byId('target');
  target.getBoundingClientRect = () => ({ top: 700, bottom: 760, left: 0, right: 1024, width: 1024, height: 60 });
  Object.defineProperty(page.bubble, 'offsetHeight', { value: 100 });
  page.fire('target', 'click');
  await tick();
  assert.equal(page.bubble.style.top, `${700 - 12 - 100}px`);
});

test('화면 아래쪽의 낮은 말풍선을 옆으로 끌어도 모서리가 화면 안에 남는다', async () => {
  const page = setup(async () => ({ ok: true, text: '번역' }));
  page.fire('target', 'click');
  await tick();
  const top = page.window.innerHeight - 60 - 8;
  page.bubble.getBoundingClientRect = () => ({ left: 312, top });
  Object.defineProperty(page.bubble, 'offsetHeight', { value: 60 });
  Object.defineProperty(page.bubble, 'offsetWidth', { value: 200 });
  page.mouse(page.grip, 'mousedown', { clientX: 500, clientY: 760 });
  page.mouse(page.byId('second'), 'mousemove', { clientX: 540, clientY: 760 });
  page.mouse(page.byId('second'), 'mouseup', { clientX: 540, clientY: 760 });
  assert.equal(page.bubble.style.height, '130px');
  assert.equal(page.bubble.style.top, `${page.window.innerHeight - 130 - 8}px`);
  assert.equal(page.bubble.style.left, '312px');
});

test('<br> 뒤 링크 앞의 공백은 교체할 자리로 남긴다', async () => {
  const page = setup(async (text) => ({ ok: true, text: text === 'docs' ? '문서' : text === 'Read first' ? '먼저 읽기' : '여기서 문서 를 보세요' }));
  const target = page.byId('target');
  target.innerHTML = 'Read first<br> <a href="#x">docs</a> are here';
  page.fire('target', 'click');
  await tick();
  page.action.click();
  await tick();
  assert.equal(target.querySelector('a').textContent, '문서');
});

test('글자 없는 안쪽 블록의 <br>은 바깥 문단의 줄바꿈으로 세지 않는다', async () => {
  const page = setup(async (text) => ({ ok: true, text: `ko(${text})` }));
  page.byId('item-a').innerHTML = 'First<br>Second<p> <br> </p>Third';
  page.fire('item-a', 'click');
  await tick();
  assert.equal(page.body.querySelectorAll('br').length, 1);
});
