// Loaded only by the local development server, before game scripts.
window.RAMI_DEVTOOLS = true;
window.__ramiDevErrors = [];
function recordDevError(kind, message, detail) {
  const entries = window.__ramiDevErrors;
  entries.push({ time: new Date().toLocaleTimeString(), kind, message: String(message), detail: String(detail || '') });
  if (entries.length > 100) entries.shift();
  window.dispatchEvent(new Event('rami-dev-error'));
}
window.addEventListener('error', e => recordDevError('Error', e.message || 'Resource failed', e.error?.stack || e.target?.src || ''), true);
window.addEventListener('unhandledrejection', e => recordDevError('Promise', e.reason?.message || e.reason, e.reason?.stack));
const originalConsoleError = console.error.bind(console);
console.error = (...args) => {
  recordDevError('Console', args.map(x => x instanceof Error ? x.stack : String(x)).join(' '));
  originalConsoleError(...args);
};
document.addEventListener('DOMContentLoaded', () => {
  import('/__dev/panel.js').catch(error => recordDevError('Panel', error.message, error.stack));
});
