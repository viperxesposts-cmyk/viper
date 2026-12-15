/* VIPER X loader - short, stable, idempotent. The bookmarklet only injects this file. */
(function () {
  try {
    var cur = document.currentScript;
    if (!cur || !cur.src) return;
    var base = new URL(cur.src).origin;
    if (window.__VIPERX__ && window.__VIPERX__.alive) { window.__VIPERX__.show(); return; }
    if (window.__VIPERX_LOADING__) return;
    window.__VIPERX_LOADING__ = true;
    var s = document.createElement('script');
    s.src = base + '/overlay.js?v=' + Date.now();
    s.async = true;
    s.onload = function () { window.__VIPERX_LOADING__ = false; if (s.parentNode) s.parentNode.removeChild(s); };
    s.onerror = function () {
      window.__VIPERX_LOADING__ = false;
      alert('VIPER X could not load. The server may be offline, or this site blocks external scripts.');
    };
    (document.head || document.documentElement).appendChild(s);
  } catch (e) { /* never break the host page */ }
})();
