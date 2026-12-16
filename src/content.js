(() => {
  const previous = globalThis.__selectiveTranslate;
  if (previous && previous.version === 2) return;
  if (previous) {
    previous.stop();
    previous.closeBubble();
  }

  const BLOCK_SELECTOR = 'p, li, blockquote, h1, h2, h3, h4, h5, h6, dd, dt, figcaption, td, th';
  const EXCLUDED_SELECTOR =
    'button, input, textarea, select, option, pre, script, style, noscript, ' +
    '[contenteditable=""], [contenteditable="true"], [hidden], [aria-hidden="true"]';
  const BUBBLE_WIDTH = 320;
  const GAP = 12;
  const EDGE = 8;
  const MIN_DRAG_LENGTH = 2;
  const MAX_DRAG_LENGTH = 5000;
  const DRAG_DISTANCE = 3;
  const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';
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
      width: ${BUBBLE_WIDTH}px; max-width: calc(100vw - ${EDGE * 2}px); max-height: 50vh;
      display: flex; flex-direction: column; border-radius: 10px;
      background: #16171a; color: #e6e7ea; border: 1px solid #2e3036;
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.35);
    }
    .head {
      display: flex; align-items: center; justify-content: space-between;
      padding: 8px 8px 8px 12px; border-bottom: 1px solid #2e3036;
      color: #9a9ca3; font-size: 12px;
    }
    .close {
      all: unset; cursor: pointer; width: 22px; height: 22px; border-radius: 6px;
      text-align: center; line-height: 22px; color: #9a9ca3; font-size: 16px;
    }
    .close:hover, .close:focus-visible { background: #2a2c31; color: #e6e7ea; }
    .body { padding: 10px 12px 12px; overflow: auto; white-space: pre-wrap; font-size: 14px; }
    .body[data-kind="status"] { color: #9a9ca3; }
    .body[data-kind="notice"] { color: #f0b860; }
    .foot { padding: 0 12px 12px; }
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
  let unsupportedNoticeShown = false;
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
  bubble.append(head, body, foot);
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
    if (typeof element.checkVisibility === 'function') {
      if (!element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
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

  // 번역 대상 텍스트와, 원문 교체에 쓸 텍스트 노드 구간을 함께 모은다.
  function collect(rootNode, boundary, range) {
    const { SHOW_TEXT, SHOW_ELEMENT } = window.NodeFilter;
    const walker = document.createTreeWalker(rootNode, SHOW_TEXT | SHOW_ELEMENT);
    const segments = [];
    let text = '';
    let lastBlock = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (range && !range.intersectsNode(node)) continue;
      if (node.nodeType === 1) {
        if (node.tagName === 'BR' && isVisible(node, boundary)) text += ' ';
        continue;
      }
      const parent = node.parentElement;
      if (!parent || parent.closest(EXCLUDED_SELECTOR) || !isVisible(parent, boundary)) continue;
      const start = range && node === range.startContainer ? range.startOffset : 0;
      const end = range && node === range.endContainer ? range.endOffset : node.nodeValue.length;
      if (end <= start) continue;
      const block = blockOf(parent);
      if (lastBlock && block !== lastBlock) text += ' ';
      lastBlock = block;
      text += node.nodeValue.slice(start, end);
      segments.push({ node, start, end, value: node.nodeValue });
    }
    return { text: text.replace(/\s+/g, ' ').trim(), segments };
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
    const viewport = window.innerWidth;
    const needed = BUBBLE_WIDTH + GAP + EDGE;
    let left;
    let top = rect.top;
    if (viewport - rect.right >= needed) {
      left = rect.right + GAP;
    } else if (rect.left >= needed) {
      left = rect.left - GAP - BUBBLE_WIDTH;
    } else {
      left = Math.max(EDGE, Math.min(rect.left, viewport - BUBBLE_WIDTH - EDGE));
      top = rect.bottom + GAP;
      if (top + bubble.offsetHeight > window.innerHeight) top = rect.top - GAP - bubble.offsetHeight;
    }
    top = Math.max(EDGE, Math.min(top, window.innerHeight - bubble.offsetHeight - EDGE));
    bubble.style.left = `${left}px`;
    bubble.style.top = `${top}px`;
  }

  function setBody(kind, text) {
    body.dataset.kind = kind;
    body.textContent = text;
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
    setBody('translation', replaced ? current.text : current.translation);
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
    if (item.replacement) {
      const { start, length } = item.replacement;
      return () => rangeRect(first.node, start, first.node, start + length, fallback);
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
    const result = await engine.translate(item.text, {
      source: item.source,
      target: item.target,
      onStatus: (status) => {
        if (id === requestId) showStatus(status);
      },
    });
    if (id === requestId) showResult(result);
  }

  function closeBubble() {
    requestId += 1;
    anchor = null;
    current = null;
    bubble.hidden = true;
  }

  // 요소 구조는 그대로 두고 텍스트 노드의 글자만 바꾼다. 원래 값을 보관해 그대로 되돌린다.
  function replaceOriginal(item) {
    const { segments } = item;
    const intact = segments.every(({ node, value }) => node.isConnected && node.nodeValue === value);
    if (!intact) return '페이지 내용이 바뀌어 원문을 교체할 수 없습니다. 다시 선택해 주세요.';
    const busy = segments.some(({ node }) => replacements.some((entry) => entry.records.some((r) => r.node === node)));
    if (busy) return '이미 교체된 부분이 포함되어 있습니다. 먼저 원문으로 되돌려 주세요.';

    const first = segments[0];
    const last = segments[segments.length - 1];
    const lead = first.value.slice(first.start, first.end).match(/^\s*/)[0];
    const trail = last.value.slice(last.start, last.end).match(/\s*$/)[0];
    const records = segments.map(({ node, value }) => ({ node, value }));
    segments.forEach(({ node, start, end, value }, index) => {
      const inserted = index === 0 ? lead + item.translation : '';
      const tail = index === segments.length - 1 ? trail : '';
      node.nodeValue = value.slice(0, start) + inserted + tail + value.slice(end);
    });
    item.replacement = { records, start: first.start + lead.length, length: item.translation.length };
    item.block = null;
    replacements.push({ item, records });
    if (item.kind === 'drag') window.getSelection().removeAllRanges();
    return null;
  }

  function restoreOriginal(item) {
    for (const { node, value } of item.replacement.records) node.nodeValue = value;
    const index = replacements.findIndex((entry) => entry.item === item);
    if (index >= 0) replacements.splice(index, 1);
    item.replacement = null;
  }

  function onAction() {
    if (!current || !current.translation) return;
    if (current.replacement) {
      restoreOriginal(current);
    } else {
      const problem = replaceOriginal(current);
      if (problem) {
        showNotice(problem);
        return;
      }
    }
    anchor = anchorOf(current);
    renderResult();
  }

  function replacementAt(x, y) {
    return replacements.find(({ item }) => {
      const { node } = item.segments[0];
      const { start, length } = item.replacement;
      if (!node.isConnected) return false;
      const range = document.createRange();
      try {
        range.setStart(node, start);
        range.setEnd(node, start + length);
      } catch {
        return false;
      }
      const rects = typeof range.getClientRects === 'function' ? Array.from(range.getClientRects()) : [];
      return rects.some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
    });
  }

  function dragItem() {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
    const range = selection.getRangeAt(0);
    const container = range.commonAncestorContainer;
    const element = container.nodeType === 1 ? container : container.parentElement;
    if (!element || element.closest(EDITABLE_SELECTOR) || host.contains(element)) return null;
    const { text, segments } = collect(element, document.body, range);
    if (!segments.length || text.length < MIN_DRAG_LENGTH || text.length > MAX_DRAG_LENGTH) return null;
    return { kind: 'drag', segments, text };
  }

  function onMouseDown(event) {
    if (event.button !== 0 || fromOwnUi(event)) {
      pointerDown = null;
      return;
    }
    pointerDown = { x: event.clientX, y: event.clientY, target: event.target };
    if (!bubble.hidden) closeBubble();
  }

  function onMouseUp(event) {
    const down = pointerDown;
    pointerDown = null;
    if (!down || selecting || event.button !== 0 || fromOwnUi(event)) return;
    const moved = Math.hypot(event.clientX - down.x, event.clientY - down.y) > DRAG_DISTANCE;
    const { clientX, clientY, detail } = event;
    // 클릭으로 선택이 풀리는 경우를 반영하려고 selection 갱신 뒤에 읽는다.
    setTimeout(() => {
      if (!moved && detail < 2) {
        const entry = replacementAt(clientX, clientY);
        if (entry) {
          requestId += 1;
          openBubble(entry.item);
          renderResult();
        }
        return;
      }
      if (!dragEnabled || selecting) return;
      if (down.target && down.target.closest && down.target.closest(EDITABLE_SELECTOR)) return;
      const item = dragItem();
      if (item) translateItem(item);
    }, 0);
  }

  const fromOwnUi = (event) => event.composedPath().includes(host);

  function onMouseMove(event) {
    if (fromOwnUi(event)) return;
    hoverTarget = pickTarget(event.target);
    placeOutline();
  }

  function onClick(event) {
    if (fromOwnUi(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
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
  window.addEventListener('scroll', onViewportChange, true);
  window.addEventListener('resize', onViewportChange);

  const toggle = () => (selecting ? stop() : start());
  const extension = globalThis.chrome;
  if (extension && extension.runtime && extension.runtime.id) {
    try {
      extension.storage.local.get('dragEnabled').then((stored) => setDragEnabled(stored.dragEnabled));
      extension.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes.dragEnabled) setDragEnabled(changes.dragEnabled.newValue);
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

  globalThis.__selectiveTranslate = { version: 2, start, stop, closeBubble, toggle, setDragEnabled };
})();
