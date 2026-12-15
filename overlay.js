/* VIPER X overlay - shadow-DOM floating scanner. All dynamic text is rendered with textContent. */
(function () {
  'use strict';
  if (window.__VIPERX__ && window.__VIPERX__.alive) { window.__VIPERX__.show(); return; }

  var script = document.currentScript;
  var ORIGIN = script && script.src ? new URL(script.src).origin : location.origin;
  var NS = 'viperx:';
  var DOUBLE_MS = 290, DRAG_PX = 6, BADGE = 56;
  var reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- storage (try/catch: may be blocked or empty) ---------- */
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(NS + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(NS + k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  };
  var S = Object.assign({ lang: 'bn', asset: 'EUR/USD', timeframe: '1m', scanSec: 3, mode: 'manual', amount: 1, expirySec: 60, holdSec: 6, alerts: true, token: '', apiBase: ORIGIN }, store.get('settings', {}));
  function saveSettings() { store.set('settings', S); }

  /* ---------- i18n ---------- */
  var T = {
    bn: {
      scanning: 'স্ক্যান হচ্ছে…', waiting: 'বিশ্লেষণের অপেক্ষা…', up: 'UP', down: 'DOWN', none: 'NO TRADE',
      source: 'সোর্স', ai: 'AI', ruleBased: 'রুল-বেজড (AI নয়)', gate: 'ডেটা/ভোলাটিলিটি গেট', asset: 'অ্যাসেট', dataTime: 'ডেটার সময়',
      score: 'অ্যাসেসমেন্ট স্কোর', scoreNote: 'এটি জেতার সম্ভাবনা নয়', why: 'কারণ', flags: 'ঝুঁকি', fellBack: 'ব্যাকআপ প্রোভাইডার ব্যবহৃত',
      settings: 'সেটিংস', close: 'বন্ধ', save: 'সেভ', mode: 'মোড', mManual: 'ম্যানুয়াল (শুধু সিগন্যাল)', mPaper: 'পেপার (সিমুলেটেড)', mDemo: 'ডেমো কানেক্টর',
      demoOff: 'ডেমো কানেক্টর উপলব্ধ নয়', tf: 'টাইমফ্রেম', scanSec: 'স্ক্যান সময় (১–১৫ সে.)', amount: 'পরিমাণ', expiry: 'এক্সপায়ারি (সে.)', hold: 'রেজাল্ট দেখানোর সময় (সে.)',
      alerts: 'অ্যালার্ট (ভাইব্রেশন/বিপ)', token: 'পাসকোড', server: 'সার্ভার URL', lang: 'ভাষা', stop: 'জরুরি STOP', resume: 'STOP তুলুন', stopped: 'STOP চালু — সব অ্যাকশন বন্ধ',
      ledger: 'পেপার লেজার', log: 'সাম্প্রতিক স্ক্যান', empty: 'কিছু নেই', saved: 'সেভ হয়েছে',
      aManual: 'ম্যানুয়াল মোড: কিছু সাবমিট হয়নি। ট্রেড করলে নিজে ব্রোকারে করুন।', aNone: 'NO TRADE: কোনো অ্যাকশন নেওয়া হয়নি।',
      aPaperOk: 'পেপার ট্রেড রেকর্ড হয়েছে (সিমুলেটেড, আসল অর্ডার নয়)।', aRejected: 'অ্যাকশন বাতিল', aWorking: 'অ্যাকশন প্রক্রিয়াধীন…',
      aDemoNo: 'ডেমো কানেক্টর নেই — কিছু সাবমিট হয়নি।', aDemoOk: 'ব্রোকার অর্ডার নিশ্চিত করেছে', aDemoNoAck: 'সাবমিট চেষ্টা হয়েছে কিন্তু ব্রোকার নিশ্চিত করেনি — ধরে নেবেন না যে অর্ডার হয়েছে।',
      eNet: 'সার্ভারে পৌঁছানো যায়নি', eAuth: 'পাসকোড ভুল/অনুপস্থিত — সেটিংসে দিন', eBusy: 'এই স্ক্যান আগে থেকেই চলছে', eRate: 'অনেক বেশি অনুরোধ, একটু পরে চেষ্টা করুন',
      eUnavail: 'AI স্ক্যানার এখন অনুপলব্ধ (সব প্রোভাইডার ব্যর্থ)', eGeneric: 'স্ক্যান ব্যর্থ', credit: 'ডেভেলপার',
      practiceNote: 'সিগন্যাল গ্যারান্টি নয়। লাভ/জয়ের নিশ্চয়তা নেই।'
    },
    en: {
      scanning: 'Scanning…', waiting: 'Waiting for analysis…', up: 'UP', down: 'DOWN', none: 'NO TRADE',
      source: 'Source', ai: 'AI', ruleBased: 'Rule-based (not AI)', gate: 'Data/volatility gate', asset: 'Asset', dataTime: 'Data time',
      score: 'Assessment score', scoreNote: 'not a win probability', why: 'Reason', flags: 'Risk', fellBack: 'backup provider used',
      settings: 'Settings', close: 'Close', save: 'Save', mode: 'Mode', mManual: 'Manual (signal only)', mPaper: 'Paper (simulated)', mDemo: 'Demo connector',
      demoOff: 'Demo connector unavailable', tf: 'Timeframe', scanSec: 'Scan time (1-15 s)', amount: 'Amount', expiry: 'Expiry (s)', hold: 'Result display (s)',
      alerts: 'Alerts (vibrate/beep)', token: 'Passcode', server: 'Server URL', lang: 'Language', stop: 'Emergency STOP', resume: 'Clear STOP', stopped: 'STOP active - all actions blocked',
      ledger: 'Paper ledger', log: 'Recent scans', empty: 'Nothing yet', saved: 'Saved',
      aManual: 'Manual mode: nothing submitted. Place any trade yourself on the broker.', aNone: 'NO TRADE: no action taken.',
      aPaperOk: 'Paper trade recorded (simulated, not a real order).', aRejected: 'Action rejected', aWorking: 'Action in progress…',
      aDemoNo: 'No demo connector - nothing submitted.', aDemoOk: 'Broker acknowledged the order', aDemoNoAck: 'Submission attempted but the broker did not acknowledge - do not assume it was placed.',
      eNet: 'Could not reach the server', eAuth: 'Passcode wrong/missing - set it in Settings', eBusy: 'This scan is already running', eRate: 'Too many requests, try again shortly',
      eUnavail: 'AI scanner unavailable (all providers failed)', eGeneric: 'Scan failed', credit: 'Developer',
      practiceNote: 'Signals are not guarantees. No profit or win rate is promised.'
    }
  };
  function t(k) { return (T[S.lang] || T.bn)[k] || k; }

  /* ---------- tiny DOM helper (text only) ---------- */
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') el.className = attrs[k];
      else if (k === 'text') el.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== undefined && attrs[k] !== null) el.setAttribute(k, attrs[k]);
    });
    for (var i = 2; i < arguments.length; i++) { var c = arguments[i]; if (c != null) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); }
    return el;
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }

  /* ---------- host + styles ---------- */
  var host = document.createElement('div');
  host.id = 'viperx-root';
  host.style.cssText = 'all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;';
  var root = host.attachShadow({ mode: 'open' });
  var css = document.createElement('style');
  css.textContent = [
    ':host{all:initial}',
    '*{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans Bengali","Hind Siliguri",sans-serif}',
    '.badge{position:fixed;width:56px;height:56px;border-radius:50%;background:#12082a center/cover no-repeat;border:2px solid #b44cff;box-shadow:0 0 14px #b44cffaa,0 0 32px #7a2cff66;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;outline:none}',
    '.badge:focus-visible{outline:2px solid #fff;outline-offset:3px}',
    '.badge.pulse::after{content:"";position:absolute;inset:-6px;border-radius:50%;border:2px solid #b44cff;opacity:.0;animation:pulse 2.4s ease-out infinite}',
    '.badge.busy{filter:saturate(1.4) brightness(1.15)}',
    '.word{position:fixed;font:800 9px/1 system-ui,sans-serif;letter-spacing:.18em;color:#d9b8ff;text-shadow:0 0 6px #b44cff;width:56px;text-align:center;pointer-events:none;white-space:nowrap}',
    '@keyframes pulse{0%{transform:scale(.9);opacity:.7}100%{transform:scale(1.35);opacity:0}}',
    '.panel{position:fixed;left:50%;top:14%;transform:translateX(-50%);width:min(92vw,340px);max-height:78vh;overflow:auto;border-radius:18px;padding:14px;color:#efe6ff;background:linear-gradient(160deg,rgba(26,10,54,.94),rgba(10,4,24,.96));border:1px solid #8f3dff99;box-shadow:0 0 0 1px #3a1a6e,0 0 28px #8f3dff66,0 18px 40px #000a;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}',
    '.hd{display:flex;align-items:center;gap:8px;margin-bottom:8px}',
    '.hd img{width:26px;height:26px;border-radius:50%;border:1px solid #b44cff}',
    '.hd b{flex:1;font-size:13px;letter-spacing:.16em;color:#e7d3ff}',
    '.x{all:unset;cursor:pointer;width:26px;height:26px;text-align:center;line-height:26px;border-radius:8px;color:#d9b8ff;font-size:16px}',
    '.x:hover,.x:focus-visible{background:#ffffff18}',
    '.wave{width:100%;height:64px;display:block}',
    '.bar{height:6px;border-radius:6px;background:#ffffff14;overflow:hidden;margin:8px 0}',
    '.bar i{display:block;height:100%;width:0;background:linear-gradient(90deg,#7a2cff,#d28bff,#7a2cff);box-shadow:0 0 10px #b44cff}',
    '.st{font-size:12px;color:#cdb6f0;text-align:center;min-height:16px}',
    '.res{display:flex;align-items:center;gap:14px;margin:4px 0 8px}',
    '.candle{position:relative;width:30px;height:84px;flex:none}',
    '.candle .w{position:absolute;left:50%;width:2px;margin-left:-1px;top:0;bottom:0;background:currentColor;opacity:.9}',
    '.candle .b{position:absolute;left:4px;right:4px;top:18px;bottom:18px;border-radius:3px;background:currentColor}',
    '.candle.up{color:#22e07a;filter:drop-shadow(0 0 8px #22e07a) drop-shadow(0 0 18px #22e07a88)}',
    '.candle.down{color:#ff3b5c;filter:drop-shadow(0 0 8px #ff3b5c) drop-shadow(0 0 18px #ff3b5c88)}',
    '.candle.none{color:#8d82a8;filter:none}',
    '.candle.none .b{top:36px;bottom:36px}',
    '.big{font-size:30px;font-weight:900;letter-spacing:.06em}',
    '.big.up{color:#22e07a;text-shadow:0 0 12px #22e07a}.big.down{color:#ff3b5c;text-shadow:0 0 12px #ff3b5c}.big.none{color:#b9aed3}',
    '.kv{font-size:12px;line-height:1.55;color:#dccbf7}.kv span{color:#9d86c9}',
    '.note{font-size:11px;color:#a994cf;margin-top:6px}',
    '.act{margin-top:8px;padding:8px 10px;border-radius:10px;font-size:12px;background:#ffffff10;border:1px solid #ffffff1f}',
    '.act.ok{border-color:#22e07a88}.act.bad{border-color:#ff3b5c88}',
    '.err{color:#ffb4c0;font-size:13px;line-height:1.5}',
    '.row{display:flex;gap:8px;align-items:center;margin:7px 0;font-size:12px}.row label{flex:1;color:#cdb6f0}',
    'input,select{all:unset;box-sizing:border-box;width:150px;padding:6px 8px;border-radius:8px;background:#ffffff12;border:1px solid #ffffff2a;color:#fff;font-size:12px}',
    'input[type=checkbox]{-webkit-appearance:checkbox;appearance:auto;accent-color:#b44cff;width:18px;height:18px;padding:0;border:0;background:none}',
    'select option{color:#000}',
    '.chips{display:flex;gap:5px}.chip{all:unset;cursor:pointer;padding:4px 8px;border-radius:8px;background:#ffffff12;border:1px solid #ffffff22;font-size:11px;color:#e9dcff}.chip.on{background:#7a2cff;border-color:#c77dff}',
    '.btn{all:unset;cursor:pointer;padding:8px 12px;border-radius:10px;background:linear-gradient(135deg,#7a2cff,#b44cff);color:#fff;font-size:12px;font-weight:700;text-align:center}',
    '.btn.sec{background:#ffffff14;font-weight:600}.btn.stop{background:#b3123a}',
    '.btns{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}.btns .btn{flex:1;min-width:90px}',
    '.mini{font-size:11px;color:#bfa9e6;margin-top:8px;border-top:1px solid #ffffff18;padding-top:6px;max-height:110px;overflow:auto}',
    '.credit{margin-top:10px;text-align:center;font-size:10px;letter-spacing:.12em;color:#8f78bb}',
    '@media (prefers-reduced-motion:reduce){.badge.pulse::after{animation:none}}'
  ].join('\n');
  root.appendChild(css);

  var badge = h('div', { class: 'badge pulse', role: 'button', tabindex: '0', 'aria-label': 'VIPER X scanner' });
  badge.style.backgroundImage = 'url("' + ORIGIN + '/viper-x-logo.png")';
  var word = h('div', { class: 'word', text: 'VIPER X' });
  var panelHost = h('div');
  root.appendChild(badge); root.appendChild(word); root.appendChild(panelHost);

  /* ---------- badge position ---------- */
  var pos = store.get('pos', null) || { x: Math.max(8, window.innerWidth - BADGE - 16), y: Math.round(window.innerHeight * 0.45) };
  function clampPos() {
    pos.x = Math.min(Math.max(4, pos.x), Math.max(4, window.innerWidth - BADGE - 4));
    pos.y = Math.min(Math.max(4, pos.y), Math.max(4, window.innerHeight - BADGE - 16));
  }
  function applyPos() { clampPos(); badge.style.left = pos.x + 'px'; badge.style.top = pos.y + 'px'; word.style.left = pos.x + 'px'; word.style.top = (pos.y + BADGE + 3) + 'px'; }
  applyPos();
  function onResize() { applyPos(); }
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);

  /* ---------- tap / double tap / drag ---------- */
  var drag = null, tapTimer = null;
  badge.addEventListener('pointerdown', function (e) {
    if (e.button !== undefined && e.button !== 0) return;
    drag = { sx: e.clientX, sy: e.clientY, ox: pos.x, oy: pos.y, moved: false, id: e.pointerId };
    try { badge.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
  });
  badge.addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    var dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) > DRAG_PX) drag.moved = true;
    if (drag.moved) { pos.x = drag.ox + dx; pos.y = drag.oy + dy; applyPos(); e.preventDefault(); }
  });
  function endPointer(e) {
    if (!drag || e.pointerId !== drag.id) return;
    var moved = drag.moved; drag = null;
    try { badge.releasePointerCapture(e.pointerId); } catch (x) { /* ignore */ }
    if (moved) { store.set('pos', pos); return; } // a drag never fires a scan
    if (e.type === 'pointercancel') return;
    if (tapTimer) { clearTimeout(tapTimer); tapTimer = null; openSettings(); return; } // double tap
    tapTimer = setTimeout(function () { tapTimer = null; startScan(); }, DOUBLE_MS); // single tap
  }
  badge.addEventListener('pointerup', endPointer);
  badge.addEventListener('pointercancel', endPointer);
  badge.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (e.shiftKey) openSettings(); else startScan(); }
  });
  badge.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  /* ---------- API ---------- */
  function api(path, opts) {
    opts = opts || {};
    var ctl = new AbortController();
    var timer = setTimeout(function () { ctl.abort(); }, opts.timeout || 25000);
    if (opts.signal) opts.signal.addEventListener('abort', function () { ctl.abort(); });
    var headers = { 'Content-Type': 'application/json' };
    if (S.token) headers.Authorization = 'Bearer ' + S.token;
    return fetch(String(S.apiBase).replace(/\/$/, '') + path, { method: opts.body ? 'POST' : 'GET', headers: headers, body: opts.body ? JSON.stringify(opts.body) : undefined, signal: ctl.signal })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, json: j }; }); })
      .finally(function () { clearTimeout(timer); });
  }
  var cachedStatus = store.get('status', null);
  function loadStatus() {
    return api('/api/status', { timeout: 8000 }).then(function (r) { if (r.status === 200) { cachedStatus = r.json; store.set('status', r.json); } return r; }).catch(function () { return null; });
  }

  /* ---------- panel plumbing ---------- */
  var panel = null, scanState = null, holdTimer = null, raf = 0;
  function closePanel() {
    if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (scanState) { scanState.cancelled = true; if (scanState.ctl) scanState.ctl.abort(); scanState = null; } // cancel/cleanup
    badge.classList.remove('busy'); badge.classList.add('pulse');
    clear(panelHost); panel = null;
  }
  function openPanel() {
    closePanel();
    panel = h('div', { class: 'panel', role: 'dialog', 'aria-live': 'polite' });
    var head = h('div', { class: 'hd' }, h('img', { src: ORIGIN + '/viper-x-logo.png', alt: '' }), h('b', { text: 'VIPER X' }), h('button', { class: 'x', 'aria-label': t('close'), text: '✕', onclick: closePanel }));
    panel.appendChild(head);
    panelHost.appendChild(panel);
    return panel;
  }
  function creditLine() {
    var who = (cachedStatus && cachedStatus.developerCredit) || 'VIPER X';
    return h('div', { class: 'credit', text: t('credit') + ' : ' + who });
  }
  function onKey(e) { if (e.key === 'Escape' && panel) closePanel(); }
  document.addEventListener('keydown', onKey, true);

  /* ---------- scan ---------- */
  function wait(ms, state) { return new Promise(function (res) { var id = setTimeout(res, ms); state.timers.push(id); }); }

  function drawWave(svg, p1, p2, ts, calm) {
    var w = 300, hgt = 64, n = 60, a = '', b = '';
    for (var i = 0; i <= n; i++) {
      var x = (i / n) * w, k = i / n, env = Math.sin(Math.PI * k);
      var amp = calm ? 4 : 18 * env;
      a += (i ? 'L' : 'M') + x.toFixed(1) + ' ' + (hgt / 2 + Math.sin(k * 14 + ts / 140) * amp).toFixed(1);
      b += (i ? 'L' : 'M') + x.toFixed(1) + ' ' + (hgt / 2 + Math.sin(k * 9 - ts / 190 + 1.7) * amp * 0.7).toFixed(1);
    }
    p1.setAttribute('d', a); p2.setAttribute('d', b);
  }

  function startScan() {
    if (scanState) return; // one running scan lock
    var p = openPanel();
    var state = scanState = { cancelled: false, timers: [], ctl: new AbortController() };
    badge.classList.add('busy'); badge.classList.remove('pulse');

    var NS_SVG = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS_SVG, 'svg'); svg.setAttribute('viewBox', '0 0 300 64'); svg.setAttribute('class', 'wave'); svg.setAttribute('aria-hidden', 'true');
    var p1 = document.createElementNS(NS_SVG, 'path'), p2 = document.createElementNS(NS_SVG, 'path');
    p1.setAttribute('fill', 'none'); p1.setAttribute('stroke', '#c77dff'); p1.setAttribute('stroke-width', '2.2'); p1.setAttribute('style', 'filter:drop-shadow(0 0 4px #b44cff)');
    p2.setAttribute('fill', 'none'); p2.setAttribute('stroke', '#7a2cff'); p2.setAttribute('stroke-width', '1.6'); p2.setAttribute('opacity', '.8');
    svg.appendChild(p2); svg.appendChild(p1);
    var barFill = h('i'); var bar = h('div', { class: 'bar' }, barFill);
    var st = h('div', { class: 'st', text: t('scanning') + ' ' + S.asset + ' · ' + S.timeframe });
    p.appendChild(svg); p.appendChild(bar); p.appendChild(st);

    var dur = Math.min(15, Math.max(1, Number(S.scanSec) || 3)) * 1000, t0 = performance.now();
    (function frame(ts) {
      if (state.cancelled) return;
      var f = Math.min(1, (ts - t0) / dur);
      barFill.style.width = (f * 100).toFixed(1) + '%';
      drawWave(svg, p1, p2, reduceMotion ? 0 : ts, reduceMotion);
      if (f >= 1) st.textContent = t('waiting');
      raf = requestAnimationFrame(frame);
    })(t0);

    var req = api('/api/scan', { body: { asset: S.asset, timeframe: S.timeframe }, signal: state.ctl.signal })
      .then(function (r) { return { r: r }; }, function (e) { return { e: e }; });
    Promise.all([req, wait(dur, state)]).then(function (out) {
      if (state.cancelled) return;
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      var o = out[0];
      if (o.e) return showError(p, state, 'eNet');
      var r = o.r;
      if (r.status === 200) return showResult(p, state, r.json);
      var map = { 401: 'eAuth', 409: 'eBusy', 429: 'eRate', 503: 'eUnavail' };
      showError(p, state, map[r.status] || 'eGeneric', r.json);
    });
  }

  function showError(p, state, key, json) {
    clear(p); scanState = null; badge.classList.remove('busy'); badge.classList.add('pulse');
    p.appendChild(h('div', { class: 'hd' }, h('img', { src: ORIGIN + '/viper-x-logo.png', alt: '' }), h('b', { text: 'VIPER X' }), h('button', { class: 'x', text: '✕', 'aria-label': t('close'), onclick: closePanel })));
    p.appendChild(h('div', { class: 'err', text: t(key) }));
    if (json && json.details && json.details.attempts) {
      p.appendChild(h('div', { class: 'note', text: json.details.attempts.map(function (a) { return a.provider + ': ' + (a.ok ? 'ok' : a.error); }).join(' | ') }));
    } else if (json && json.message && key === 'eGeneric') {
      p.appendChild(h('div', { class: 'note', text: String(json.message).slice(0, 120) }));
    }
    p.appendChild(creditLine());
    // Failures stay visible until the user closes them.
  }

  function logScan(res) {
    var l = store.get('log', []); l.unshift({ t: Date.now(), a: res.asset, tf: res.timeframe, d: res.direction, s: res.source }); store.set('log', l.slice(0, 20));
  }

  function alertUser(dir) {
    if (!S.alerts) return;
    try { if (navigator.vibrate) navigator.vibrate(dir === 'UP' ? [90] : dir === 'DOWN' ? [60, 50, 60] : [30]); } catch (e) { /* ignore */ }
    try {
      var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      var ctx = new AC(), o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = dir === 'UP' ? 880 : dir === 'DOWN' ? 440 : 600; g.gain.value = 0.04;
      o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.12); setTimeout(function () { try { ctx.close(); } catch (e) { /* ignore */ } }, 400);
    } catch (e) { /* ignore */ }
  }

  function kv(label, value) { return h('div', { class: 'kv' }, h('span', { text: label + ': ' }), document.createTextNode(String(value))); }

  function showResult(p, state, res) {
    clear(p);
    badge.classList.remove('busy'); badge.classList.add('pulse');
    var dir = res.direction === 'UP' ? 'up' : res.direction === 'DOWN' ? 'down' : 'none';
    var label = dir === 'up' ? t('up') : dir === 'down' ? t('down') : t('none');
    p.appendChild(h('div', { class: 'hd' }, h('img', { src: ORIGIN + '/viper-x-logo.png', alt: '' }), h('b', { text: 'VIPER X' }), h('button', { class: 'x', text: '✕', 'aria-label': t('close'), onclick: closePanel })));
    var candle = h('div', { class: 'candle ' + dir }, h('div', { class: 'w' }), h('div', { class: 'b' }));
    p.appendChild(h('div', { class: 'res' }, candle, h('div', { class: 'big ' + dir, text: label })));
    var src = res.source === 'ai' || res.source === 'ai-dual' ? t('ai') + ' · ' + res.provider + ' · ' + (res.servedModel || res.model) : res.source === 'rule-based' ? t('ruleBased') : t('gate');
    p.appendChild(kv(t('source'), src));
    p.appendChild(kv(t('asset'), res.asset + ' · ' + res.timeframe));
    if (res.dataTimestamp) p.appendChild(kv(t('dataTime'), new Date(res.dataTimestamp).toLocaleTimeString()));
    if (res.source !== 'data-gate' && res.source !== 'volatility-gate') {
      p.appendChild(kv(t('score'), Number(res.confidence).toFixed(2) + ' (' + t('scoreNote') + ')'));
    }
    if (res.fellBack) p.appendChild(h('div', { class: 'note', text: t('fellBack') }));
    p.appendChild(kv(t('why'), res.rationale || '-'));
    if (res.risk_flags && res.risk_flags.length) p.appendChild(kv(t('flags'), res.risk_flags.join(', ')));
    var act = h('div', { class: 'act', text: t('aWorking') });
    p.appendChild(act);
    p.appendChild(h('div', { class: 'note', text: t('practiceNote') }));
    p.appendChild(creditLine());
    logScan(res); alertUser(res.direction);

    function setAct(text, cls) { act.textContent = text; act.className = 'act' + (cls ? ' ' + cls : ''); }
    function finish() {
      if (state.cancelled) return;
      scanState = null; // scan lock released; result stays up for holdSec then auto-closes
      holdTimer = setTimeout(closePanel, Math.min(20, Math.max(2, Number(S.holdSec) || 6)) * 1000);
    }
    function reasons(j) { return (j && (j.reasons || []).join(', ')) || (j && j.error) || ''; }

    if (res.direction !== 'UP' && res.direction !== 'DOWN') { setAct(t('aNone')); return finish(); }
    if (S.mode === 'manual') { setAct(t('aManual')); return finish(); }
    var path = S.mode === 'demo' ? '/api/demo/trade' : '/api/paper/trade';
    api(path, { body: { scanId: res.scanId, amount: Number(S.amount), expirySec: Number(S.expirySec) }, signal: state.ctl.signal, timeout: 20000 }).then(function (r) {
      if (state.cancelled) return;
      var j = r.json || {};
      if (S.mode === 'paper') return j.status === 'recorded' ? setAct(t('aPaperOk'), 'ok') : setAct(t('aRejected') + ': ' + reasons(j), 'bad');
      if (j.status === 'accepted') setAct(t('aDemoOk') + ' (' + j.orderId + ')', 'ok');
      else if (j.status === 'unavailable') setAct(t('aDemoNo'), 'bad');
      else if (j.status === 'attempted_no_ack') setAct(t('aDemoNoAck'), 'bad');
      else setAct(t('aRejected') + ': ' + reasons(j), 'bad');
    }, function () { if (!state.cancelled) setAct(t('aRejected') + ': ' + t('eNet'), 'bad'); }).then(finish);
  }

  /* ---------- settings ---------- */
  function openSettings() {
    if (scanState) return;
    var p = openPanel();
    var st = (cachedStatus && cachedStatus.limits) || { assets: [S.asset], timeframes: ['1m', '5m'], expirySec: [60, 300], maxAmount: 5 };
    var modes = (cachedStatus && cachedStatus.modes) || { demo: false };
    var f = {};
    function row(label, control) { return h('div', { class: 'row' }, h('label', { text: label }), control); }
    function sel(opts, val, fmt) { var s = h('select'); opts.forEach(function (o) { var op = h('option', { value: String(o), text: fmt ? fmt(o) : String(o) }); if (String(o) === String(val)) op.selected = true; s.appendChild(op); }); return s; }

    f.lang = sel(['bn', 'en'], S.lang, function (x) { return x === 'bn' ? 'বাংলা' : 'English'; });
    f.mode = sel(['manual', 'paper'].concat(modes.demo ? ['demo'] : []), S.mode, function (x) { return x === 'manual' ? t('mManual') : x === 'paper' ? t('mPaper') : t('mDemo'); });
    f.asset = sel(st.assets, S.asset);
    f.tf = sel(st.timeframes, S.timeframe);
    f.scan = h('input', { type: 'number', min: '1', max: '15', step: '1', value: String(S.scanSec) });
    var chips = h('div', { class: 'chips' }); [3, 5, 7, 10].forEach(function (n) { chips.appendChild(h('button', { class: 'chip' + (Number(S.scanSec) === n ? ' on' : ''), text: n + 's', onclick: function () { f.scan.value = String(n); Array.prototype.forEach.call(chips.children, function (c) { c.className = 'chip' + (c.textContent === n + 's' ? ' on' : ''); }); } })); });
    f.amount = h('input', { type: 'number', min: '0.01', max: String(st.maxAmount || 5), step: '0.5', value: String(S.amount) });
    f.expiry = sel(st.expirySec, S.expirySec);
    f.hold = h('input', { type: 'number', min: '2', max: '20', step: '1', value: String(S.holdSec) });
    f.alerts = h('input', { type: 'checkbox' }); f.alerts.checked = !!S.alerts;
    f.token = h('input', { type: 'password', value: S.token, autocomplete: 'off', placeholder: '(optional)' });
    f.server = h('input', { type: 'text', value: S.apiBase });

    [[t('lang'), f.lang], [t('mode'), f.mode], [t('asset'), f.asset], [t('tf'), f.tf], [t('scanSec'), f.scan]].forEach(function (a) { p.appendChild(row(a[0], a[1])); });
    p.appendChild(h('div', { class: 'row' }, h('label', { text: '' }), chips));
    [[t('amount'), f.amount], [t('expiry'), f.expiry], [t('hold'), f.hold], [t('alerts'), f.alerts], [t('token'), f.token], [t('server'), f.server]].forEach(function (a) { p.appendChild(row(a[0], a[1])); });
    if (!modes.demo) p.appendChild(h('div', { class: 'note', text: t('demoOff') }));

    var msg = h('div', { class: 'note' });
    var stopBtn = h('button', { class: 'btn stop', text: t('stop') });
    function refreshStop() { stopBtn.textContent = cachedStatus && cachedStatus.stopped ? t('resume') : t('stop'); msg.textContent = cachedStatus && cachedStatus.stopped ? t('stopped') : ''; }
    stopBtn.addEventListener('click', function () {
      var next = !(cachedStatus && cachedStatus.stopped);
      api('/api/stop', { body: { stopped: next } }).then(function (r) { if (r.status === 200) { cachedStatus = Object.assign({}, cachedStatus, { stopped: r.json.stopped }); store.set('status', cachedStatus); } refreshStop(); }).catch(function () { msg.textContent = t('eNet'); });
    });
    function save() {
      S.lang = f.lang.value; S.mode = f.mode.value; S.asset = f.asset.value; S.timeframe = f.tf.value;
      S.scanSec = Math.min(15, Math.max(1, Math.round(Number(f.scan.value) || 3)));
      S.amount = Math.max(0.01, Number(f.amount.value) || 1); S.expirySec = Number(f.expiry.value) || 60;
      S.holdSec = Math.min(20, Math.max(2, Math.round(Number(f.hold.value) || 6)));
      S.alerts = f.alerts.checked; S.token = f.token.value.trim(); S.apiBase = f.server.value.trim() || ORIGIN;
      saveSettings(); closePanel();
    }
    var ledgerBox = h('div', { class: 'mini', text: '' });
    function showLedger() {
      ledgerBox.textContent = '…';
      api('/api/paper/ledger?limit=5').then(function (r) {
        clear(ledgerBox);
        var rows = (r.json && r.json.trades) || [];
        if (!rows.length) { ledgerBox.textContent = t('ledger') + ': ' + t('empty'); return; }
        ledgerBox.appendChild(h('div', { text: t('ledger') + ' (SIMULATED)' }));
        rows.forEach(function (x) { ledgerBox.appendChild(h('div', { text: [x.asset, x.direction, x.amount, x.status + (x.result ? ':' + x.result : ''), x.pnl != null ? x.pnl : ''].join(' · ') })); });
      }).catch(function () { ledgerBox.textContent = t('eNet'); });
    }
    p.appendChild(h('div', { class: 'btns' }, h('button', { class: 'btn', text: t('save'), onclick: save }), h('button', { class: 'btn sec', text: t('ledger'), onclick: showLedger }), stopBtn));
    p.appendChild(msg); p.appendChild(ledgerBox);
    var l = store.get('log', []);
    var logBox = h('div', { class: 'mini' }, h('div', { text: t('log') }));
    if (!l.length) logBox.appendChild(h('div', { text: t('empty') }));
    l.slice(0, 8).forEach(function (x) { logBox.appendChild(h('div', { text: new Date(x.t).toLocaleTimeString() + ' · ' + x.a + ' ' + x.tf + ' · ' + x.d + ' · ' + x.s })); });
    p.appendChild(logBox);
    p.appendChild(creditLine());
    refreshStop();
    loadStatus().then(function (r) { if (r && r.status === 200 && panel === p) { /* refresh stop state only; keep user's unsaved edits */ refreshStop(); } });
  }

  /* ---------- lifecycle ---------- */
  document.documentElement.appendChild(host);
  loadStatus();
  window.__VIPERX__ = {
    alive: true,
    show: function () { host.style.display = ''; applyPos(); badge.classList.add('pulse'); },
    destroy: function () {
      closePanel(); if (tapTimer) clearTimeout(tapTimer);
      window.removeEventListener('resize', onResize); window.removeEventListener('orientationchange', onResize);
      document.removeEventListener('keydown', onKey, true);
      if (host.parentNode) host.parentNode.removeChild(host);
      window.__VIPERX__ = null;
    },
    _test: { startScan: startScan, openSettings: openSettings, settings: S }
  };
})();
