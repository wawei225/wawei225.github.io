/*
 * Portfolio tracker. Load it at the end of <body>:
 *   <script src="/styles/java/tracker.js" data-endpoint="https://YOUR-PROJECT.vercel.app"></script>
 *
 * Names come from attributes in the page, never from visible text:
 *   <body data-page="home">
 *   <section data-section="projects" data-view="scroll">   view when scrolled into sight for 1 second
 *   <div data-section="result" data-view="shown">          view when first displayed (tabs)
 *   <a data-item="resume" data-item-type="button">         click
 *   data-position="2" (optional), data-submit (records submit_form instead of click_item)
 */
(() => {
  'use strict';
  if (window.top !== window.self) return; // notebooks embedded in a page must not count as visits

  const endpoint = document.currentScript.dataset.endpoint.replace(/\/$/, '');
  const page = document.body.dataset.page; // a page without a name is not tracked, but can still offer opting out

  const ENGAGE_SECONDS = [3, 10, 30, 60, 180];
  const SESSION_GAP_MS = 30 * 60 * 1000;
  const SECTION_DWELL_MS = 1000;
  const FLUSH_MS = 500;
  const SCROLL_PIXELS = 100; // less can be an accident

  // Storage can be blocked. Tracking then falls back to counting only.
  const store = {
    get(key) { try { return localStorage.getItem(`jh_${key}`); } catch { return null; } },
    set(key, value) { try { localStorage.setItem(`jh_${key}`, value); return true; } catch { return false; } },
    remove(key) { try { localStorage.removeItem(`jh_${key}`); } catch { /* nothing stored */ } },
  };
  const uuid = () => crypto.randomUUID();
  const visible = () => document.visibilityState === 'visible';

  const url = new URL(location.href);
  const owner = url.searchParams.get('owner'); // open the site once with ?owner=1 to mark your own browser
  if (owner === '1') store.set('owner', '1');
  if (owner === '0') store.remove('owner');
  if (owner !== null) {
    url.searchParams.delete('owner');
    history.replaceState(history.state, '', url);
  }

  let mode = null; // null until known, then 'full' or 'count'
  let optedOut = store.get('optout') === '1';
  let waiting = []; // events recorded before the mode is known
  let queue = [];
  let flushTimer = 0;
  let entry = {};
  let pageLoadId = '';

  window.JHTrack = {
    optOut() { ['visitor', 'session', 'seq', 'last', 'mode'].forEach(store.remove); optedOut = store.set('optout', '1'); waiting = []; queue = []; return optedOut; },
    optIn() { store.remove('optout'); optedOut = false; },
    isOptedOut: () => optedOut,
    visitorId: () => store.get('visitor'),
  };
  if (!page) return;

  // Adds the session and order number. In count mode nothing is stored and no id exists.
  function stamp(event) {
    if (mode !== 'full') return event;
    const now = Date.parse(event.event_time);
    const last = Number(store.get('last')) || 0;
    if (!store.get('session') || now - last > SESSION_GAP_MS) {
      store.set('session', uuid());
      store.set('seq', '0');
    }
    const seq = (Number(store.get('seq')) || 0) + 1;
    store.set('seq', String(seq));
    store.set('last', String(now));
    return { ...event, session_id: store.get('session'), event_seq: seq };
  }

  function setMode(next) {
    if (mode) return;
    mode = next === 'full' && (store.get('visitor') || store.set('visitor', uuid())) ? 'full' : 'count';
    if (mode === 'full') store.set('mode', 'full');
    queue.push(...waiting.map(stamp));
    waiting = [];
    scheduleFlush();
  }

  function flush() {
    clearTimeout(flushTimer);
    flushTimer = 0;
    if (optedOut || !mode || queue.length === 0) return;
    const body = JSON.stringify({
      visitor_id: mode === 'full' ? store.get('visitor') : null,
      context: {
        screen_size: `${screen.width}x${screen.height}`,
        language: navigator.language,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        touch_points: navigator.maxTouchPoints,
        webdriver: navigator.webdriver === true,
        is_owner: store.get('owner') === '1',
        entry, // how this page was reached, for the notification
        page_load_id: pageLoadId, // only prevents a second notification, never stored with the events
      },
      events: queue.splice(0, 50),
    });
    // Plain text avoids an extra permission request, and a beacon survives leaving the page.
    if (!navigator.sendBeacon(`${endpoint}/api/events`, body)) {
      fetch(`${endpoint}/api/events`, { method: 'POST', body, keepalive: true }).catch(() => {});
    }
    if (queue.length) flush();
  }
  function scheduleFlush() { if (!flushTimer) flushTimer = setTimeout(flush, FLUSH_MS); }

  function track(event_name, fields = {}) {
    if (optedOut) return;
    const event = { event_id: uuid(), event_time: new Date().toISOString(), event_name, page_name: page, ...fields };
    if (mode) { queue.push(stamp(event)); scheduleFlush(); } else waiting.push(event);
  }

  // view_page

  function source() {
    const properties = {};
    const ref = url.searchParams.get('ref');
    const utm = url.searchParams.get('utm_source');
    if (ref) properties.ref = ref;
    if (utm) properties.utm_source = utm;
    try {
      if (document.referrer) {
        const { host } = new URL(document.referrer);
        properties.referrer = host === location.host ? 'internal' : host;
      }
    } catch { /* unreadable referrer */ }
    return properties;
  }

  // view_section

  let seen = new Set();
  function viewSection(section_name) {
    if (seen.has(section_name)) return;
    seen.add(section_name);
    track('view_section', { section_name });
  }

  function checkShown() {
    document.querySelectorAll('[data-view="shown"]').forEach((element) => {
      if (element.getClientRects().length) viewSection(element.dataset.section);
    });
  }

  const dwell = new Map();
  const onScreen = new Set();
  function updateDwell(element) {
    if (onScreen.has(element) && visible() && !seen.has(element.dataset.section)) {
      if (!dwell.has(element)) dwell.set(element, setTimeout(() => viewSection(element.dataset.section), SECTION_DWELL_MS));
    } else {
      clearTimeout(dwell.get(element));
      dwell.delete(element);
    }
  }
  const observer = new IntersectionObserver((entries) => {
    for (const { target, intersectionRatio, intersectionRect, isIntersecting } of entries) {
      const enough = isIntersecting && (intersectionRatio >= 0.5 || intersectionRect.height >= innerHeight / 2);
      if (enough) onScreen.add(target); else onScreen.delete(target);
      updateDwell(target);
    }
  }, { threshold: Array.from({ length: 51 }, (_, i) => i / 50) });
  const scrollSections = document.querySelectorAll('[data-view="scroll"]');

  // engage_page: counts only while the tab is visible

  let activeMs = 0;
  let reached = 0;
  let lastTick = performance.now();
  function tick() {
    const now = performance.now();
    // A long gap means the device slept, so one tick never adds more than two seconds.
    if (visible()) activeMs += Math.min(now - lastTick, 2000);
    lastTick = now;
    while (reached < ENGAGE_SECONDS.length && activeMs >= ENGAGE_SECONDS[reached] * 1000) {
      track('engage_page', { properties: { seconds: ENGAGE_SECONDS[reached] } });
      reached += 1;
    }
  }

  // interact_page: the first thing a person does on the page. Any real use of the page counts, so nothing
  // has to be listed when the site changes. Not counted: loading, waiting, moving the mouse, small scrolls,
  // switching or closing tabs, and the privacy link. Only the kind is recorded, never which key.

  let interacted = false;
  let lastInput = -Infinity;
  let scrollFrom = 0;
  let mouseOverFrame = false;

  function interact(type) {
    if (interacted) return;
    interacted = true;
    track('interact_page', { properties: { type } });
  }

  function watchInteraction() {
    const on = (name, handler) => document.addEventListener(name, (event) => { if (event.isTrusted) handler(event); }, { capture: true, passive: true });
    const input = () => { lastInput = performance.now(); };

    on('wheel', input);
    on('touchmove', (event) => { input(); if (event.touches.length > 1) interact('touch'); });
    on('mousedown', () => { scrollFrom = scrollY; input(); }); // also starts dragging the scroll bar
    on('mousemove', (event) => { if (event.buttons) input(); });
    window.addEventListener('scroll', () => {
      // The page also scrolls by itself, for example to an anchor. Only scrolling right after input counts.
      const byHand = performance.now() - lastInput < 1500;
      if (!byHand) scrollFrom = scrollY;
      else if (Math.abs(scrollY - scrollFrom) >= SCROLL_PIXELS) interact('scroll');
    }, { passive: true });

    on('click', (event) => {
      if (event.target.closest?.('[data-no-track]')) return;
      if (event.pointerType === 'touch') interact('touch');
      else interact(event.detail === 0 ? 'key' : 'click'); // Enter on a link arrives as a click without a pointer
    });
    on('contextmenu', () => interact('click'));
    on('keydown', (event) => {
      input();
      const shortcut = event.ctrlKey || event.metaKey || event.altKey || /^(F\d+|Control|Meta|Alt|Shift|Escape|Unidentified)$/.test(event.key);
      if (!shortcut) interact('key');
    });
    on('copy', () => interact('key'));

    // What happens inside an embedded chart is hidden. A click into it only shows as the page losing focus.
    on('mouseover', (event) => { mouseOverFrame = event.target.tagName === 'IFRAME'; });
    window.addEventListener('blur', () => {
      setTimeout(() => { if (mouseOverFrame && visible() && document.activeElement?.tagName === 'IFRAME') interact('click'); });
    });
  }

  // click_item and submit_form

  function destination(element) {
    const href = element.getAttribute('href');
    if (!href) return undefined;
    if (element.protocol === 'mailto:') return 'email';
    if (element.host !== location.host) return 'external';
    return /\.pdf$/i.test(element.pathname) ? 'file' : 'internal';
  }

  function onClick(event) {
    if (event.type === 'auxclick' && event.button !== 1) return; // middle click opens a new tab
    const element = event.target.closest?.('[data-item]');
    if (element) {
      const fields = {
        section_name: element.closest('[data-section]')?.dataset.section,
        item_name: element.dataset.item,
        item_type: element.dataset.itemType,
        properties: {},
      };
      if (element.hasAttribute('data-submit')) {
        setTimeout(() => track('submit_form', { ...fields, properties: formResult() })); // after the page shows its result
      } else {
        const to = destination(element);
        if (to) fields.properties.destination = to;
        if (element.dataset.position) fields.properties.position = Number(element.dataset.position);
        track('click_item', fields);
      }
    }
    setTimeout(checkShown); // a click may have opened a tab
  }

  // Page specific: the sample size calculator and the slides of the cannabis project

  function formResult() {
    const message = document.getElementById('result')?.textContent ?? '';
    let result = 'error';
    if (/^Required sample size.*: \d+$/.test(message)) result = 'success';
    else if (/^Please fill/.test(message)) result = 'missing_fields';
    return { result, mde_type: document.querySelector('input[name="mde-type"]:checked')?.value };
  }

  function viewSlide() {
    const slides = window.swiperV;
    if (page === 'cannabis' && slides) viewSection(`slide_${String(slides.activeIndex + 1).padStart(2, '0')}`);
  }
  function onSlideChange() {
    viewSlide();
    if (performance.now() - lastInput < 1500) interact('scroll'); // the slides replace scrolling on that page
  }

  function startPage() {
    seen = new Set();
    activeMs = 0;
    reached = 0;
    lastTick = performance.now();
    interacted = false;
    scrollFrom = scrollY;
    entry = source();
    pageLoadId = uuid();
    track('view_page', { properties: entry });
    checkShown();
    viewSlide();
    scrollSections.forEach((element) => { observer.unobserve(element); observer.observe(element); });
  }

  function start() {
    startPage();
    setInterval(tick, 1000);
    watchInteraction();
    document.addEventListener('click', onClick, true);
    document.addEventListener('auxclick', onClick, true);
    window.swiperV?.on('slideChange', onSlideChange);
    document.addEventListener('visibilitychange', () => {
      tick();
      onScreen.forEach(updateDwell);
      if (!visible()) flush();
    });
    window.addEventListener('pagehide', () => {
      tick();
      if (!mode) setMode('count'); // left before the answer came: count the visit, keep it anonymous
      flush();
    });
    // The back button can restore a page without loading it again.
    window.addEventListener('pageshow', (event) => { if (event.persisted) startPage(); });

    const recent = Date.now() - (Number(store.get('last')) || 0) < SESSION_GAP_MS;
    if (store.get('mode') === 'full' && recent) setMode('full');
    else {
      fetch(`${endpoint}/api/mode`, { cache: 'no-store' })
        .then((response) => response.json())
        .then((answer) => setMode(answer.mode), () => setMode('count'));
    }
  }

  if (optedOut) return;
  if (document.prerendering) document.addEventListener('prerenderingchange', start, { once: true });
  else start();
})();
