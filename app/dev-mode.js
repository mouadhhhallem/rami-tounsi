// Developer mode is opt-in on hosted copies of the game.
if (!window.RAMI_DEVTOOLS && new URLSearchParams(location.search).get('dev') === '1') {
  window.RAMI_DEVTOOLS = true;
  window.RAMI_HOSTED_DEVTOOLS = true;
  window.__ramiDevErrors = [];
  const record = (kind, message, detail = '') => {
    window.__ramiDevErrors.push({ time: new Date().toLocaleTimeString(), kind, message: String(message), detail: String(detail) });
    if (window.__ramiDevErrors.length > 100) window.__ramiDevErrors.shift();
    window.dispatchEvent(new Event('rami-dev-error'));
  };
  window.addEventListener('error', e => record('Error', e.message || 'Resource failed', e.error?.stack || ''), true);
  window.addEventListener('unhandledrejection', e => record('Promise', e.reason?.message || e.reason, e.reason?.stack || ''));
  const panel = new URL('../devtools/panel.js', document.currentScript.src);
  document.addEventListener('DOMContentLoaded', () => import(panel.href).catch(error => record('Panel', error.message)));
}
