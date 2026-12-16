(() => {
  if (globalThis.__selectiveTranslate) {
    globalThis.__selectiveTranslate.toggle();
    return;
  }

  const BLOCK_SELECTOR = 'p, li, blockquote, h1, h2, h3, h4, h5, h6, dd, dt, figcaption, td, th';
  const EXCLUDED_SELECTOR =
    'button, input, textarea, select, option, pre, script, style, noscript, ' +
    '[contenteditable=""], [contenteditable="true"], [hidden], [aria-hidden="true"]';
  const BUBBLE_WIDTH = 320;
  const GAP = 12;
  const EDGE = 8;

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
  `;

  let selecting = false;
  let hoverTarget = null;
  let bubbleTarget = null;
  let requestId = 0;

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
  head.append(el('span', 'title', '번역 · 영어 → 한국어'), closeButton);
  bubble.append(head, body);
  outline.hidden = hint.hidden = bubble.hidden = true;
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

  function visibleText(block) {
    const { SHOW_TEXT, SHOW_ELEMENT } = window.NodeFilter;
    const walker = document.createTreeWalker(block, SHOW_TEXT | SHOW_ELEMENT);
    let text = '';
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === 1) {
        if (node.tagName === 'BR' && isVisible(node, block)) text += ' ';
        continue;
      }
      const parent = node.parentElement;
      if (!parent || parent.closest(EXCLUDED_SELECTOR) || !isVisible(parent, block)) continue;
      text += node.nodeValue;
    }
    return text.replace(/\s+/g, ' ').trim();
  }

  function hasOwnText(element) {
    return Array.from(element.childNodes).some((node) => node.nodeType === 3 && node.nodeValue.trim());
  }

  function pickTarget(node) {
    if (!node || node.nodeType !== 1 || node.closest(EXCLUDED_SELECTOR)) return null;
    const block = node.closest(BLOCK_SELECTOR) || (hasOwnText(node) ? node : null);
    if (!block || block === document.body || block === document.documentElement) return null;
    const text = visibleText(block);
    return text ? { block, text } : null;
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
    if (!bubbleTarget) return;
    const rect = bubbleTarget.getBoundingClientRect();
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

  function showResult(result) {
    if (result.ok) {
      setBody('translation', result.text);
    } else if (result.reason === 'unsupported') {
      setBody('notice', '이 페이지에서는 Chrome 내장 번역(Translator API)을 사용할 수 없습니다.\n데스크톱 Chrome 138 이상과 HTTPS 페이지가 필요합니다. 원문은 그대로 유지됩니다.');
    } else if (result.reason === 'pair-unavailable') {
      setBody('notice', '이 기기에서는 영어 → 한국어 내장 번역을 사용할 수 없습니다.\n원문은 그대로 유지됩니다.');
    } else {
      setBody('notice', `번역하지 못했습니다. 원문은 그대로 유지됩니다.\n${result.message || ''}`.trim());
    }
  }

  async function translateTarget({ block, text }) {
    const id = ++requestId;
    bubbleTarget = block;
    setBody('status', '번역 준비 중…');
    bubble.hidden = false;
    placeBubble();
    const result = await globalThis.SelectiveTranslateEngine.translate(text, {
      onStatus: (status) => {
        if (id === requestId) showStatus(status);
      },
    });
    if (id === requestId) showResult(result);
  }

  function closeBubble() {
    requestId += 1;
    bubbleTarget = null;
    bubble.hidden = true;
  }

  const fromOwnUi = (event) => event.composedPath().includes(host);

  function onMouseMove(event) {
    if (fromOwnUi(event)) return;
    const picked = pickTarget(event.target);
    hoverTarget = picked ? picked.block : null;
    placeOutline();
  }

  function onClick(event) {
    if (fromOwnUi(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const picked = pickTarget(event.target);
    if (!picked) return;
    stop();
    translateTarget(picked);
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

  document.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('scroll', onViewportChange, true);
  window.addEventListener('resize', onViewportChange);

  globalThis.__selectiveTranslate = {
    start,
    stop,
    closeBubble,
    toggle: () => (selecting ? stop() : start()),
  };
  start();
})();
