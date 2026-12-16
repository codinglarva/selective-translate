(() => {
  const previous = globalThis.__selectiveTranslate;
  if (previous && previous.version === 3) return;
  if (previous) {
    previous.stop();
    previous.closeBubble();
  }

  const BLOCK_SELECTOR = 'p, li, blockquote, h1, h2, h3, h4, h5, h6, dd, dt, figcaption, td, th';
  const EXCLUDED_SELECTOR =
    'button, input, textarea, select, option, pre, script, style, noscript, ' +
    '[contenteditable]:not([contenteditable="false"]), [hidden], [aria-hidden="true"]';
  const SIDE_WIDTH = 320;
  const MAX_WIDTH = 560;
  const MIN_WIDTH = 160;
  const MIN_HEIGHT = 130;
  const MIN_AUTO_HEIGHT = 120;
  const GAP = 12;
  const EDGE = 8;
  const MIN_DRAG_LENGTH = 2;
  const MAX_DRAG_LENGTH = 5000;
  const DRAG_DISTANCE = 3;
  const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
  const LANGUAGE_NAMES = { en: '영어', ko: '한국어' };

  const STYLES = `
    :host { all: initial; position: fixed; top: 0; left: 0; z-index: 2147483647; }
    .outline, .hint, .bubble {
      position: fixed; box-sizing: border-box;
      font: 13px/1.5 Inter, -apple-system, "Segoe UI", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif;
    }
    [hidden] { display: none !important; }
    .outline {
      pointer-events: none; border: 2px solid #5b8def; border-radius: 6px;
      background: rgba(91, 141, 239, 0.08);
    }
    .hint {
      top: 12px; left: 50%; transform: translateX(-50%); pointer-events: none;
      padding: 6px 12px; border-radius: 999px; white-space: nowrap;
      background: #16171a; color: #e6e7ea; border: 1px solid #2e3036;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3);
    }
    .bubble {
      width: max-content; min-width: ${MIN_WIDTH}px; max-width: ${MAX_WIDTH}px; max-height: 60vh;
      display: flex; flex-direction: column; border-radius: 10px; overflow: hidden; color-scheme: dark;
      background: #16171a; color: #e6e7ea; border: 1px solid #2e3036;
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.35);
    }
    .head {
      flex: none; display: flex; align-items: center; justify-content: space-between;
      padding: 8px 8px 8px 12px; border-bottom: 1px solid #2e3036;
      color: #9a9ca3; font-size: 12px;
    }
    .close {
      all: unset; cursor: pointer; width: 22px; height: 22px; border-radius: 6px;
      text-align: center; line-height: 22px; color: #9a9ca3; font-size: 16px;
    }
    .close:hover, .close:focus-visible { background: #2a2c31; color: #e6e7ea; }
    .body {
      flex: 1 1 auto; min-height: 0; padding: 10px 12px 12px; overflow: auto;
      white-space: pre-wrap; overflow-wrap: anywhere; font-size: 14px;
    }
    .para + .para { margin-top: 10px; }
    .para[data-role="heading"] { font-weight: 700; font-size: 16px; }
    .para[data-role="item"] { position: relative; padding-left: 14px; }
    .para[data-role="item"]::before { content: "•"; position: absolute; left: 2px; color: #9a9ca3; }
    .para[data-role="item"] + .para[data-role="item"] { margin-top: 4px; }
    .grip {
      position: absolute; right: 0; bottom: 0; width: 16px; height: 16px; cursor: nwse-resize;
      border-bottom-right-radius: 10px;
      background: linear-gradient(135deg, transparent 50%, #8b8e97 50%, #8b8e97 60%, transparent 60%, transparent 70%, #8b8e97 70%, #8b8e97 80%, transparent 80%);
    }
    .body[data-kind="status"] { color: #9a9ca3; }
    .body[data-kind="notice"] { color: #f0b860; }
    .foot { flex: none; padding: 8px 12px 12px; }
    .action {
      all: unset; cursor: pointer; box-sizing: border-box; padding: 4px 10px; border-radius: 6px;
      border: 1px solid #2e3036; color: #e6e7ea; font-size: 12px;
    }
    .action:hover, .action:focus-visible { background: #2a2c31; }
  `;

  let selecting = false;
  let hoverTarget = null;
  let anchor = null;
  let current = null;
  let requestId = 0;
  let dragEnabled = true;
  let pointerDown = null;
  let lastGestureMoved = false;
  let unsupportedNoticeShown = false;
  // 사용자가 모서리를 끌어 정한 말풍선 크기. null이면 글 길이에 맞춘다.
  let manualSize = null;
  let resizing = false;
  const replacements = [];

  const host = document.createElement('div');
  host.id = 'selective-translate-root';
  const root = host.attachShadow({ mode: 'open' });
  if (root.adoptedStyleSheets && typeof window.CSSStyleSheet === 'function') {
    const sheet = new window.CSSStyleSheet();
    sheet.replaceSync(STYLES);
    root.adoptedStyleSheets = [sheet];
  } else {
    const style = document.createElement('style');
    style.textContent = STYLES;
    root.append(style);
  }

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    return node;
  };

  const outline = el('div', 'outline');
  const hint = el('div', 'hint', '번역할 문단을 클릭하세요 · Esc 취소');
  const bubble = el('div', 'bubble');
  const head = el('div', 'head');
  const closeButton = el('button', 'close', '×');
  const body = el('div', 'body');
  closeButton.type = 'button';
  closeButton.setAttribute('aria-label', '번역 닫기');
  closeButton.addEventListener('click', closeBubble);
  body.setAttribute('role', 'status');
  body.setAttribute('aria-live', 'polite');
  const title = el('span', 'title', '번역');
  const foot = el('div', 'foot');
  const actionButton = el('button', 'action');
  actionButton.type = 'button';
  actionButton.addEventListener('click', onAction);
  foot.append(actionButton);
  head.append(title, closeButton);
  const grip = el('div', 'grip');
  grip.title = '끌어서 크기 조절 · 더블클릭하면 자동 크기';
  grip.addEventListener('mousedown', onGripDown);
  grip.addEventListener('dblclick', () => setManualSize(null, true));
  bubble.append(head, body, foot, grip);
  outline.hidden = hint.hidden = bubble.hidden = foot.hidden = true;
  root.append(outline, hint, bubble);

  // 화면 밖으로 밀거나 1px로 잘라 숨기는 방식(sr-only 등)
  function isClippedAway(element) {
    const rect = element.getBoundingClientRect();
    if (rect.right + window.scrollX < 0 || rect.bottom + window.scrollY < 0) return true;
    const style = window.getComputedStyle(element);
    if (/^rect\((0(px)?[,\s]*){4}\)$/.test(style.clip || '')) return true;
    return (rect.width <= 1 || rect.height <= 1) && /hidden|clip/.test(style.overflow || '');
  }

  function isVisible(element, boundary) {
    // display: contents 요소는 상자가 없어 checkVisibility가 항상 false이므로 상자가 있는 조상으로 판단한다.
    let box = element;
    while (box.parentElement && window.getComputedStyle(box).display === 'contents') box = box.parentElement;
    if (typeof box.checkVisibility === 'function') {
      if (!box.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    }
    if (window.getComputedStyle(element).visibility === 'hidden') return false;
    for (let node = element; node && node !== boundary; node = node.parentElement) {
      if (window.getComputedStyle(node).display === 'none' || isClippedAway(node)) return false;
    }
    return true;
  }

  function blockOf(element) {
    let node = element;
    while (node.parentElement && /^(inline|contents)/.test(window.getComputedStyle(node).display || 'inline')) {
      node = node.parentElement;
    }
    return node;
  }

  const isEditable = (element) => !!element && (element.isContentEditable || !!element.closest(EDITABLE_SELECTOR));
  const sliceOf = (segment) => segment.value.slice(segment.start, segment.end);
  const isBlank = (text) => !text.trim();

  // 번역 대상 텍스트를 문단(블록) 단위 그룹으로 모은다. 각 그룹은 원문 교체에 쓸 텍스트 노드 구간을 가진다.
  // 문장 중간의 버튼 글자는 문맥(context)으로만 번역기에 넘기고, 버튼 자체는 바꾸지 않는다.
  function collect(rootNode, boundary, range) {
    const { SHOW_TEXT, SHOW_ELEMENT } = window.NodeFilter;
    const walker = document.createTreeWalker(rootNode, SHOW_TEXT | SHOW_ELEMENT);
    const groups = [];
    let group = null;
    let lineBreaks = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (range && !range.intersectsNode(node)) continue;
      if (node.nodeType === 1) {
        if (node.tagName === 'BR' && group && isVisible(node, boundary)) lineBreaks += 1;
        continue;
      }
      const parent = node.parentElement;
      if (!parent) continue;
      const excluded = parent.closest(EXCLUDED_SELECTOR) || (parent.isContentEditable ? parent : null);
      const context =
        !!excluded &&
        excluded.tagName === 'BUTTON' &&
        !(excluded.parentElement && excluded.parentElement.closest(EXCLUDED_SELECTOR));
      if ((excluded && !context) || !isVisible(parent, boundary)) continue;
      const start = range && node === range.startContainer ? range.startOffset : 0;
      const end = range && node === range.endContainer ? range.endOffset : node.nodeValue.length;
      if (end <= start) continue;
      const block = blockOf(parent);
      if (!group || group.block !== block || lineBreaks) {
        // <br> 뒤의 글자는 같은 문단의 다음 줄로 따로 번역한다. continued는 그 사이 <br>의 개수다.
        group = { block, parts: [], continued: group && group.block === block ? lineBreaks : 0 };
        groups.push(group);
      }
      lineBreaks = 0;
      group.parts.push({ node, start, end, value: node.nodeValue, context });
    }
    const kept = [];
    // 글자가 없어 빠지는 줄의 <br> 개수는 다음 줄로 넘겨 빈 줄을 잃지 않는다.
    let skipped = 0;
    let skippedBlock = null;
    for (const { block, parts, continued } of groups) {
      const translatable = (part) => typeof part !== 'string' && !part.context && !isBlank(sliceOf(part));
      const first = parts.findIndex(translatable);
      if (first < 0) {
        skipped = (skippedBlock === block ? skipped : 0) + continued;
        skippedBlock = block;
        continue;
      }
      const last = parts.length - 1 - [...parts].reverse().findIndex(translatable);
      const inner = parts.filter((part, index) => typeof part === 'string' || !part.context || (index > first && index < last));
      const text = inner
        .map((part) => (typeof part === 'string' ? part : sliceOf(part)))
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
      const segments = inner.filter((part) => typeof part !== 'string');
      const previous = kept[kept.length - 1];
      const role = /^H[1-6]$/.test(block.tagName) ? 'heading' : block.tagName === 'LI' ? 'item' : 'plain';
      kept.push({ block, text, segments, role, continued: previous && previous.block === block ? continued + (skippedBlock === block ? skipped : 0) : 0 });
      skipped = 0;
    }
    return {
      text: kept.map((entry) => entry.text).join('\n'),
      groups: kept,
      segments: kept.flatMap((entry) => entry.segments.filter((segment) => !segment.context)),
    };
  }

  function visibleText(block) {
    return collect(block, block).text;
  }

  function hasOwnText(element) {
    return Array.from(element.childNodes).some((node) => node.nodeType === 3 && node.nodeValue.trim());
  }

  function pickTarget(node) {
    if (!node || node.nodeType !== 1 || node.closest(EXCLUDED_SELECTOR)) return null;
    const block = node.closest(BLOCK_SELECTOR) || (hasOwnText(node) ? node : null);
    if (!block || block === document.body || block === document.documentElement) return null;
    return visibleText(block) ? block : null;
  }

  function placeOutline() {
    if (!hoverTarget) {
      outline.hidden = true;
      return;
    }
    const rect = hoverTarget.getBoundingClientRect();
    outline.style.top = `${rect.top - 4}px`;
    outline.style.left = `${rect.left - 4}px`;
    outline.style.width = `${rect.width + 8}px`;
    outline.style.height = `${rect.height + 8}px`;
    outline.hidden = false;
  }

  function placeBubble() {
    if (!anchor) return;
    const rect = anchor();
    const { viewport, viewportHeight } = viewportSize();
    const widest = viewport - EDGE * 2;
    const limit = Math.min(MAX_WIDTH, widest);
    if (manualSize) {
      bubble.style.width = `${Math.min(manualSize.width, widest)}px`;
      bubble.style.height = `${Math.min(manualSize.height, viewportHeight - EDGE * 2)}px`;
      bubble.style.maxWidth = bubble.style.maxHeight = 'none';
    } else {
      bubble.style.width = bubble.style.height = bubble.style.maxHeight = '';
      bubble.style.maxWidth = `${limit}px`;
    }
    // 글 길이에 맞춘 너비. 옆자리가 좁으면 SIDE_WIDTH까지는 줄여서 옆에 둔다.
    let width = bubble.offsetWidth;
    const needed = manualSize ? width : Math.min(width, SIDE_WIDTH);
    const rightRoom = viewport - rect.right - GAP - EDGE;
    const leftRoom = rect.left - GAP - EDGE;
    const room = rightRoom >= needed ? rightRoom : leftRoom >= needed ? leftRoom : 0;
    if (room && width > room) {
      bubble.style.maxWidth = `${room}px`;
      width = bubble.offsetWidth;
    }
    let left;
    let top = rect.top;
    if (room && room === rightRoom) {
      left = rect.right + GAP;
    } else if (room) {
      left = rect.left - GAP - width;
    } else {
      left = Math.max(EDGE, Math.min(rect.left, viewport - width - EDGE));
      const below = viewportHeight - rect.bottom - GAP - EDGE;
      const above = rect.top - GAP - EDGE;
      // 아래·위 어디에도 다 들어가지 않으면 원문을 덮지 않게 넓은 쪽 높이로 줄인다(본문은 안에서 스크롤).
      const space = Math.max(below, above);
      if (!manualSize && bubble.offsetHeight > space && space >= MIN_AUTO_HEIGHT) bubble.style.maxHeight = `${space}px`;
      const height = bubble.offsetHeight;
      top = height <= below || below >= above ? rect.bottom + GAP : rect.top - GAP - height;
    }
    top = Math.max(EDGE, Math.min(top, viewportHeight - bubble.offsetHeight - EDGE));
    bubble.style.left = `${left}px`;
    bubble.style.top = `${top}px`;
  }

  // 스크롤바를 뺀 화면 크기. 말풍선이 스크롤바 밑으로 들어가지 않게 한다.
  function viewportSize() {
    const page = document.documentElement;
    return {
      // 쿼크 모드에서는 clientHeight가 문서 전체 높이라 창 크기를 넘지 않게 한다.
      viewport: Math.min(page.clientWidth || window.innerWidth, window.innerWidth),
      viewportHeight: Math.min(page.clientHeight || window.innerHeight, window.innerHeight),
    };
  }

  function saveSetting(key, value) {
    const extension = globalThis.chrome;
    try {
      if (!extension || !extension.runtime || !extension.runtime.id) return;
      if (value === null) extension.storage.local.remove(key);
      else extension.storage.local.set({ [key]: value });
    } catch {
      // 확장이 다시 로드된 뒤의 옛 탭에서는 저장할 수 없다.
    }
  }

  function setManualSize(size, save) {
    const valid = size && Number.isFinite(size.width) && Number.isFinite(size.height);
    // 방금 끌어서 정한 크기가 저장 알림으로 되돌아온 것이면 말풍선을 옮기지 않는다.
    if (valid && manualSize && manualSize.width === size.width && manualSize.height === size.height) return;
    manualSize = valid ? { width: Math.max(MIN_WIDTH, size.width), height: Math.max(MIN_HEIGHT, size.height) } : null;
    if (save) saveSetting('bubbleSize', manualSize);
    if (!bubble.hidden) placeBubble();
  }

  // 모서리를 끄는 동안에는 말풍선 위치를 그대로 두고 크기만 바꾼다.
  function onGripDown(event) {
    if (event.button !== 0) return;
    event.preventDefault();
    const from = { x: event.clientX, y: event.clientY, width: bubble.offsetWidth, height: bubble.offsetHeight };
    const box = bubble.getBoundingClientRect();
    const { viewport, viewportHeight } = viewportSize();
    resizing = true;
    const onMove = (move) => {
      const width = from.width + move.clientX - from.x;
      const height = from.height + move.clientY - from.y;
      manualSize = {
        width: Math.max(MIN_WIDTH, Math.min(width, viewport - box.left - EDGE)),
        height: Math.max(MIN_HEIGHT, Math.min(height, viewportHeight - box.top - EDGE)),
      };
      bubble.style.width = `${manualSize.width}px`;
      bubble.style.height = `${manualSize.height}px`;
      bubble.style.maxWidth = bubble.style.maxHeight = 'none';
      // 최소 크기로 커지면서 화면 밖으로 나가면 그만큼만 옮겨 모서리가 화면 안에 남게 한다.
      bubble.style.left = `${Math.max(EDGE, Math.min(box.left, viewport - manualSize.width - EDGE))}px`;
      bubble.style.top = `${Math.max(EDGE, Math.min(box.top, viewportHeight - manualSize.height - EDGE))}px`;
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('mouseup', onUp, true);
      if (manualSize) saveSetting('bubbleSize', manualSize);
      // 끌기 끝에 생기는 클릭이 페이지 동작으로 처리되지 않게 클릭이 지나간 뒤에 푼다.
      setTimeout(() => {
        resizing = false;
      }, 0);
    };
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('mouseup', onUp, true);
  }

  function setBody(kind, text) {
    body.dataset.kind = kind;
    body.textContent = text;
    placeBubble();
  }

  // 문단마다 간격을 두고, 제목은 굵게, 목록 항목은 점을 붙여 보여준다. 문단 안 줄바꿈은 줄을 바꾼다.
  function setParagraphs(groups, textOf) {
    body.dataset.kind = 'translation';
    body.textContent = '';
    let para = null;
    for (const group of groups) {
      if (group.continued && para) {
        for (let count = 0; count < group.continued; count += 1) para.append(document.createElement('br'));
      } else {
        para = el('div', 'para');
        para.dataset.role = group.role;
        body.append(para);
      }
      para.append(textOf(group));
    }
    body.scrollTop = 0;
    placeBubble();
  }

  function showStatus(status) {
    if (status.state === 'downloading') {
      const percent = Math.round((status.progress || 0) * 100);
      setBody('status', `번역 언어 팩을 내려받는 중입니다… ${percent}%\n처음 한 번만 필요하며, 완료되면 바로 번역합니다.`);
    } else if (status.state === 'translating') {
      setBody('status', '번역 중…');
    }
  }

  function pairLabel() {
    return `${LANGUAGE_NAMES[current.source]} → ${LANGUAGE_NAMES[current.target]}`;
  }

  function renderResult() {
    const replaced = !!current.replacement;
    title.textContent = replaced ? `원문 · ${LANGUAGE_NAMES[current.source]}` : `번역 · ${pairLabel()}`;
    actionButton.textContent = replaced ? '원문으로 되돌리기' : '원문 교체';
    foot.hidden = false;
    setParagraphs(current.groups, (group) => (replaced ? group.text : group.translation));
  }

  function showNotice(text) {
    foot.hidden = true;
    setBody('notice', text);
  }

  function showResult(result) {
    if (result.ok) {
      current.translation = result.text;
      renderResult();
    } else if (result.reason === 'unsupported') {
      showNotice('이 페이지에서는 Chrome 내장 번역(Translator API)을 사용할 수 없습니다.\n데스크톱 Chrome 138 이상과 HTTPS 페이지가 필요합니다. 원문은 그대로 유지됩니다.');
    } else if (result.reason === 'pair-unavailable') {
      showNotice(`이 기기에서는 ${pairLabel()} 내장 번역을 사용할 수 없습니다.\n원문은 그대로 유지됩니다.`);
    } else {
      showNotice(`번역하지 못했습니다. 원문은 그대로 유지됩니다.\n${result.message || ''}`.trim());
    }
  }

  function rangeRect(startNode, start, endNode, end, fallback) {
    const range = document.createRange();
    try {
      range.setStart(startNode, Math.min(start, startNode.nodeValue.length));
      range.setEnd(endNode, Math.min(end, endNode.nodeValue.length));
    } catch {
      return fallback.getBoundingClientRect();
    }
    if (typeof range.getBoundingClientRect !== 'function') return fallback.getBoundingClientRect();
    const rect = range.getBoundingClientRect();
    return rect.width || rect.height ? rect : fallback.getBoundingClientRect();
  }

  function anchorOf(item) {
    if (item.block) return () => item.block.getBoundingClientRect();
    const first = item.segments[0];
    const last = item.segments[item.segments.length - 1];
    const fallback = first.node.parentElement || document.documentElement;
    if (item.replacement && item.replacement.spans.length) {
      const { spans } = item.replacement;
      const from = spans[0];
      const to = spans[spans.length - 1];
      return () => rangeRect(from.node, from.start, to.node, to.start + to.length, fallback);
    }
    return () => rangeRect(first.node, first.start, last.node, last.end, fallback);
  }

  function openBubble(item) {
    current = item;
    anchor = anchorOf(item);
    if (!host.isConnected) document.documentElement.append(host);
    bubble.hidden = false;
  }

  // item: { kind: 'paragraph' | 'drag', block?, segments, text }
  async function translateItem(item) {
    const id = ++requestId;
    const engine = globalThis.SelectiveTranslateEngine;
    const quiet = item.kind === 'drag';
    if (!engine.supported()) {
      if (quiet && unsupportedNoticeShown) return;
      unsupportedNoticeShown = true;
      openBubble(item);
      title.textContent = '번역';
      showResult({ ok: false, reason: 'unsupported' });
      return;
    }
    const source = await engine.detect(item.text);
    if (id !== requestId) return;
    if (!source) {
      if (quiet) return;
      openBubble(item);
      title.textContent = '번역';
      showNotice('영어와 한국어 텍스트만 번역할 수 있습니다. 원문은 그대로 유지됩니다.');
      return;
    }
    item.source = source;
    item.target = source === 'ko' ? 'en' : 'ko';
    openBubble(item);
    title.textContent = `번역 · ${pairLabel()}`;
    foot.hidden = true;
    setBody('status', '번역 준비 중…');
    // 문단마다 따로 번역해, 교체할 때 번역문이 원래 문단에 들어가게 한다.
    for (const group of item.groups) {
      const result = await engine.translate(group.text, {
        source: item.source,
        target: item.target,
        onStatus: (status) => {
          if (id === requestId) showStatus(status);
        },
      });
      if (id !== requestId) return;
      if (!result.ok) {
        showResult(result);
        return;
      }
      group.translation = result.text;
    }
    showResult({ ok: true, text: item.groups.map((group) => group.translation).join('\n') });
  }

  function closeBubble() {
    requestId += 1;
    anchor = null;
    current = null;
    bubble.hidden = true;
  }

  // 서식이 걸린 조각(굵은 글씨·링크)이나 문맥용 버튼 글자를 따로 번역한 결과. 실패하면 null.
  async function translatePiece(segment, item) {
    const source = sliceOf(segment).replace(/\s+/g, ' ').trim();
    const result = await globalThis.SelectiveTranslateEngine.translate(source, {
      source: item.source,
      target: item.target,
    });
    if (!result.ok) return null;
    const text = result.text.trim();
    return /[.!?。]$/.test(source) ? text : text.replace(/[.。]+$/, '');
  }

  // 그룹의 각 텍스트 구간에 넣을 글자를 정한다(Map: segment → 새 글자). 번역 실패 시 null.
  // 1) 문단 전체 번역문 안에서 서식 조각의 번역을 순서대로 찾아 그 자리에 서식을 유지한다.
  // 2) 찾지 못하면 조각마다 따로 번역한 결과를 넣는다(서식 유지 우선).
  // 문장 번역(text) 안에서 서식 조각의 번역(piece)이 놓인 자리를 찾는다.
  // 그대로 없으면 조각 번역과 겹치는 가장 긴 부분(절반 이상)을 그 자리로 본다. 예: "우리의 도움말 센터" → "도움말 센터"
  // 같은 표현이 남은 서식 조각 수(wanted)보다 많이 나오면 자리를 알 수 없으므로 null을 돌려준다.
  function locate(text, piece, from, wanted) {
    const count = (needle) => text.slice(from).split(needle).length - 1;
    if (text.indexOf(piece, from) >= 0) {
      return count(piece) > wanted ? null : { at: text.indexOf(piece, from), length: piece.length };
    }
    const least = Math.max(2, Math.ceil(piece.length / 2));
    // 낱말 중간에서 시작하는 자리는 다른 낱말의 일부일 수 있어 받지 않는다(한국어 조사 때문에 끝은 따지지 않는다).
    const atWordStart = (at) => at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1]);
    // 영어처럼 띄어 쓰는 글자에서는 낱말 끝도 맞아야 한다. 예: "year"의 "ar"가 "arrived" 앞에 붙지 않게 한다.
    const latin = /[a-z0-9]/i;
    const splitsWord = (end) => end < text.length && latin.test(text[end - 1]) && latin.test(text[end]);
    for (let length = piece.length - 1; length >= least; length -= 1) {
      const hits = new Set();
      for (let start = 0; start + length <= piece.length; start += 1) {
        const part = piece.slice(start, start + length);
        if (part !== part.trim()) continue;
        for (let at = text.indexOf(part, from); at >= 0; at = text.indexOf(part, at + 1)) {
          if (atWordStart(at) && !splitsWord(at + length)) hits.add(at);
        }
      }
      // 같은 길이로 겹치는 자리가 둘 이상이면 어느 쪽인지 알 수 없다.
      if (hits.size > 1) return null;
      if (hits.size === 1) return { at: [...hits][0], length };
    }
    return null;
  }

  async function layoutGroup(group, item) {
    const whole = group.translation.trim();
    const editable = group.segments.filter((segment) => !segment.context);
    const solid = editable.filter((segment) => !isBlank(sliceOf(segment)));
    const layout = new Map(editable.map((segment) => [segment, '']));
    if (solid.length === 1 && editable.length === group.segments.length) {
      layout.set(solid[0], whole);
      return layout;
    }

    const weights = new Map();
    for (const segment of solid) {
      const parent = segment.node.parentElement;
      weights.set(parent, (weights.get(parent) || 0) + sliceOf(segment).trim().length);
    }
    // 바탕 글자: 다른 조각을 모두 감싸는 요소의 글자. 없으면 글자가 가장 많은 요소로 본다.
    const parents = [...weights.keys()];
    const base =
      parents.find((parent) => parents.every((other) => parent.contains(other))) ||
      [...weights].reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0];
    const isAnchor = (segment) =>
      segment.context || (!isBlank(sliceOf(segment)) && segment.node.parentElement !== base);

    const pieces = new Map();
    for (const segment of group.segments) {
      if (!isAnchor(segment)) continue;
      const piece = await translatePiece(segment, item);
      if (piece === null) return null;
      pieces.set(segment, piece);
    }

    const lower = whole.toLowerCase().length === whole.length ? whole.toLowerCase() : whole;
    let matched = true;
    let position = 0;
    let slots = [];
    let previous = null;
    let carry = '';
    const fillGap = (gap) => {
      const slot = slots.find((segment) => !isBlank(sliceOf(segment))) || slots[0];
      slots = [];
      // 넣을 일반 글자 자리가 없으면(선택이 서식 조각에서 시작하거나 끝난 경우) 이웃한 서식 조각에 붙인다.
      if (slot) layout.set(slot, gap);
      else if (gap && previous && !previous.context) layout.set(previous, layout.get(previous) + gap);
      else if (gap.trim()) carry = gap;
      return true;
    };
    for (const segment of group.segments) {
      if (!isAnchor(segment)) {
        slots.push(segment);
        continue;
      }
      const piece = pieces.get(segment);
      const rest = group.segments.slice(group.segments.indexOf(segment));
      const wanted = rest.filter((other) => isAnchor(other) && pieces.get(other) === piece).length;
      const found = piece ? locate(lower, piece.toLowerCase(), position, wanted) : null;
      if (!found || !fillGap(whole.slice(position, found.at))) {
        matched = false;
        break;
      }
      if (carry && segment.context) {
        matched = false;
        break;
      }
      if (!segment.context) layout.set(segment, carry + whole.slice(found.at, found.at + found.length));
      carry = '';
      position = found.at + found.length;
      previous = segment;
    }
    if (matched && fillGap(whole.slice(position)) && !carry) return layout;

    // 서식 자리를 찾지 못하면 서식보다 문장을 우선한다: 문장 번역을 바탕 글자 자리에 넣고 나머지는 비운다.
    for (const segment of editable) layout.set(segment, '');
    const slot = solid.find((segment) => !isAnchor(segment)) || solid[0];
    // 뒤에 버튼이 남아 있으면 번역문과 버튼이 붙지 않게 원래 있던 공백을 둔다.
    const beforeButton = group.segments.slice(group.segments.indexOf(slot) + 1).some((segment) => segment.context);
    layout.set(slot, whole + (beforeButton ? sliceOf(slot).match(/\s*$/)[0] : ''));
    return layout;
  }

  const isIntact = (item) => item.segments.every(({ node, value }) => node.isConnected && node.nodeValue === value);

  // 요소 구조는 그대로 두고 텍스트 노드의 글자만 바꾼다. 원래 값을 보관해 그대로 되돌린다.
  async function replaceOriginal(item) {
    const changed = '페이지 내용이 바뀌어 원문을 교체할 수 없습니다. 다시 선택해 주세요.';
    if (!isIntact(item)) return changed;
    const busy = item.segments.some(({ node }) =>
      replacements.some((entry) => entry.records.some((record) => record.node === node)),
    );
    if (busy) return '이미 교체된 부분이 포함되어 있습니다. 먼저 원문으로 되돌려 주세요.';

    const layouts = [];
    for (const group of item.groups) {
      const layout = await layoutGroup(group, item);
      if (!layout) return '번역하지 못해 원문을 교체할 수 없습니다. 원문은 그대로 유지됩니다.';
      layouts.push(layout);
    }
    if (current !== item) return null;
    if (!isIntact(item)) return changed;

    const records = [];
    const spans = [];
    for (const layout of layouts) {
      const entries = [...layout];
      entries.forEach(([segment, content], index) => {
        const { node, start, end, value } = segment;
        const original = sliceOf(segment);
        let inserted = content;
        if (index === 0 && !/^\s/.test(inserted)) inserted = original.match(/^\s*/)[0] + inserted;
        if (index === entries.length - 1 && !/\s$/.test(inserted)) inserted += original.match(/\s*$/)[0];
        const replaced = value.slice(0, start) + inserted + value.slice(end);
        node.nodeValue = replaced;
        records.push({ node, value, replaced });
        const shown = inserted.trim();
        if (shown) spans.push({ node, start: start + inserted.indexOf(shown), length: shown.length });
      });
    }
    item.replacement = { records, spans };
    item.block = null;
    replacements.push({ item, records });
    if (item.kind === 'drag') window.getSelection().removeAllRanges();
    return null;
  }

  // 교체 뒤에 페이지가 그 글자를 바꿨다면 덮어쓰지 않는다.
  function restoreOriginal(item) {
    const { records } = item.replacement;
    // 잠시 떼어진 것뿐이면 돌아올 수 있으므로 기록을 남긴다.
    const same = ({ node, replaced }) => node.nodeValue === replaced;
    const changed = !records.every(same);
    const detached = records.some(({ node }) => !node.isConnected);
    if (!changed && detached) return '교체한 부분이 지금 페이지에 없어 원문으로 되돌릴 수 없습니다.';
    // 페이지가 바꾼 글자는 두고, 그대로인 글자만 되돌린다.
    for (const record of records.filter(same)) record.node.nodeValue = record.value;
    const index = replacements.findIndex((entry) => entry.item === item);
    if (index >= 0) replacements.splice(index, 1);
    item.replacement = null;
    return changed ? '교체한 뒤 페이지가 바꾼 부분은 원문으로 되돌릴 수 없습니다.' : null;
  }

  async function onAction() {
    const item = current;
    if (!item || !item.translation || item.pending) return;
    item.pending = true;
    let problem;
    try {
      problem = item.replacement ? restoreOriginal(item) : await replaceOriginal(item);
    } finally {
      item.pending = false;
    }
    if (current !== item) return;
    if (problem) {
      showNotice(problem);
      return;
    }
    anchor = anchorOf(item);
    renderResult();
  }

  // target: 실제로 클릭된 요소. 교체된 글자를 덮고 있는 다른 요소의 클릭은 제외한다.
  function replacementAt(x, y, target) {
    return replacements.find(({ item }) =>
      item.replacement.spans.some(({ node, start, length }) => {
        if (!node.isConnected || !target.contains(node)) return false;
        const range = document.createRange();
        try {
          range.setStart(node, start);
          range.setEnd(node, start + length);
        } catch {
          return false;
        }
        const rects = typeof range.getClientRects === 'function' ? Array.from(range.getClientRects()) : [];
        return rects.some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
      }),
    );
  }

  function dragItem() {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
    const range = selection.getRangeAt(0);
    const container = range.commonAncestorContainer;
    const element = container.nodeType === 1 ? container : container.parentElement;
    if (!element || isEditable(element) || host.contains(element)) return null;
    const collected = collect(element, document.body, range);
    const { text, segments } = collected;
    if (!segments.length || text.length < MIN_DRAG_LENGTH || text.length > MAX_DRAG_LENGTH) return null;
    return { kind: 'drag', ...collected };
  }

  function onMouseDown(event) {
    if (event.button !== 0 || fromOwnUi(event)) {
      pointerDown = null;
      return;
    }
    lastGestureMoved = false;
    pointerDown = { x: event.clientX, y: event.clientY, target: event.target };
    if (!bubble.hidden) closeBubble();
  }

  function onMouseUp(event) {
    const down = pointerDown;
    pointerDown = null;
    lastGestureMoved =
      !!down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > DRAG_DISTANCE;
    if (!down || selecting || event.button !== 0 || fromOwnUi(event)) return;
    if (!lastGestureMoved && event.detail < 2) return;
    // 클릭으로 선택이 풀리는 경우를 반영하려고 selection 갱신 뒤에 읽는다.
    setTimeout(() => {
      if (!dragEnabled || selecting) return;
      if (isEditable(down.target && down.target.closest ? down.target : null)) return;
      const item = dragItem();
      if (item) translateItem(item);
    }, 0);
  }

  // 교체된 글자를 클릭하면 되돌리기 말풍선을 다시 연다. 링크 안이어도 이동하지 않는다.
  // Ctrl·Shift 등과 함께 누른 클릭은 페이지 동작을 그대로 둔다.
  function onReopenClick(event) {
    if (selecting || resizing || event.button !== 0 || lastGestureMoved || fromOwnUi(event)) return;
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const entry = replacementAt(event.clientX, event.clientY, event.target);
    if (!entry) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    requestId += 1;
    openBubble(entry.item);
    renderResult();
  }

  const fromOwnUi = (event) => event.composedPath().includes(host);

  function onMouseMove(event) {
    if (fromOwnUi(event)) return;
    hoverTarget = pickTarget(event.target);
    placeOutline();
  }

  function onClick(event) {
    if (fromOwnUi(event) || resizing) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    // 드래그 끝에 생기는 클릭은 문단 선택으로 보지 않는다.
    if (lastGestureMoved) return;
    const block = pickTarget(event.target);
    if (!block) return;
    stop();
    translateItem({ kind: 'paragraph', block, ...collect(block, block) });
  }

  function onKeyDown(event) {
    if (event.key !== 'Escape') return;
    if (selecting) {
      stop();
    } else if (!bubble.hidden) {
      closeBubble();
    } else {
      return;
    }
    event.stopPropagation();
  }

  function onViewportChange() {
    placeOutline();
    placeBubble();
  }

  function start() {
    if (selecting) return;
    selecting = true;
    lastGestureMoved = false;
    if (current && current.kind === 'drag') closeBubble();
    if (!host.isConnected) document.documentElement.append(host);
    hint.hidden = false;
    document.addEventListener('mousemove', onMouseMove, true);
    document.addEventListener('click', onClick, true);
  }

  function stop() {
    if (!selecting) return;
    selecting = false;
    hoverTarget = null;
    outline.hidden = hint.hidden = true;
    document.removeEventListener('mousemove', onMouseMove, true);
    document.removeEventListener('click', onClick, true);
  }

  function setDragEnabled(value) {
    dragEnabled = value !== false;
    if (!dragEnabled && current && current.kind === 'drag' && !current.replacement) closeBubble();
  }

  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('mousedown', onMouseDown, true);
  document.addEventListener('mouseup', onMouseUp, true);
  document.addEventListener('click', onReopenClick, true);
  window.addEventListener('scroll', onViewportChange, true);
  window.addEventListener('resize', onViewportChange);

  const toggle = () => (selecting ? stop() : start());
  const extension = globalThis.chrome;
  if (extension && extension.runtime && extension.runtime.id) {
    try {
      extension.storage.local.get(['dragEnabled', 'bubbleSize']).then((stored) => {
        setDragEnabled(stored.dragEnabled);
        setManualSize(stored.bubbleSize, false);
      });
      extension.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes.dragEnabled) setDragEnabled(changes.dragEnabled.newValue);
        if (area === 'local' && changes.bubbleSize && !resizing) setManualSize(changes.bubbleSize.newValue, false);
      });
      extension.runtime.onMessage.addListener((message, sender, respond) => {
        if (!message || message.type !== 'toggle-paragraph-mode') return;
        toggle();
        respond({ ok: true });
      });
    } catch (error) {
      console.warn('Selective Translate: 확장 연결을 사용할 수 없습니다.', error);
    }
  }

  globalThis.__selectiveTranslate = { version: 3, start, stop, closeBubble, toggle, setDragEnabled };
})();
