(() => {
  'use strict';
  const zoom = window.api?.zoom;
  if (!zoom) return;
  let status, timer;
  function show(factor) {
    if (!document.body) return;
    if (!status) {
      status = document.createElement('output');
      status.id = 'app-zoom-status';
      status.setAttribute('role', 'status');
      status.setAttribute('aria-live', 'polite');
      status.style.cssText = 'position:fixed;top:48px;right:18px;z-index:2147483647;padding:8px 12px;border:1px solid #ffffff35;border-radius:8px;background:#17171fee;color:#fff;font:12px/1.4 system-ui;pointer-events:none;';
      document.body.append(status);
    }
    status.textContent = `${Math.round(factor * 100)}% · Ctrl + 0 to reset`;
    status.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => { status.hidden = true; }, 1800);
  }
  window.addEventListener('wheel', event => {
    if ((!event.ctrlKey && !event.metaKey) || !event.deltaY) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    zoom.wheel(event.deltaY, event.deltaMode);
  }, { capture: true, passive: false });
  window.addEventListener('keydown', event => {
    if ((!event.ctrlKey && !event.metaKey) || event.altKey) return;
    let action;
    if (['+', '=', 'Add'].includes(event.key) || event.code === 'NumpadAdd') action = 'in';
    else if (['-', '_', 'Subtract'].includes(event.key) || event.code === 'NumpadSubtract') action = 'out';
    else if (event.key === '0' || event.code === 'Numpad0') action = 'reset';
    if (!action) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    zoom.change(action);
  }, true);
  zoom.onChange(show);
})();
