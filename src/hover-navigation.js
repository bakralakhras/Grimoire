'use strict';

window.SanctumNavigation = {
  setup(nav) {
    if (!nav || nav.dataset.hoverReady) return;
    nav.dataset.hoverReady = 'true';
    const titlebar = document.getElementById('titlebar');
    const header = document.createElement('header');
    header.id = 'design-window-header';
    header.append(titlebar, nav);
    const reveal = document.createElement('button');
    reveal.id = 'design-nav-reveal'; reveal.type = 'button';
    reveal.setAttribute('aria-label', 'Show navigation and window controls');
    reveal.setAttribute('aria-controls', header.id);
    reveal.setAttribute('aria-expanded', 'false');
    document.body.append(header, reveal);
    document.body.classList.add('design-hover-navigation');
    let pointerInside = false, keyboardInside = false, keyboard = false, previousFocus = null, hideTimer;
    const inside = target => target === reveal || header.contains(target);
    const disabled = () => header.getBoundingClientRect().height === 0;
    const firstControl = () => !nav.classList.contains('hidden') ? nav.querySelector('button') : titlebar.querySelector('button');
    const modalOpen = () => document.querySelector('[data-design-dialog]:not(.hidden),.archive-import-backdrop:not(.hidden)');
    const update = () => {
      const unavailable = disabled();
      if (unavailable) { pointerInside = false; keyboardInside = false; }
      const open = !unavailable && (pointerInside || keyboardInside);
      if (header.classList.contains('is-revealed') !== open) header.classList.toggle('is-revealed', open);
      if (reveal.classList.contains('hidden') !== unavailable) reveal.classList.toggle('hidden', unavailable);
      reveal.setAttribute('aria-expanded', String(open));
    };
    const enter = event => {
      if (event.pointerType === 'touch') return;
      clearTimeout(hideTimer); pointerInside = true; update();
    };
    const leave = event => {
      if (event.pointerType === 'touch') return;
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => { pointerInside = false; update(); }, 220);
    };
    for (const element of [reveal, header]) {
      element.addEventListener('pointerenter', enter);
      element.addEventListener('pointerleave', leave);
      element.addEventListener('focusin', event => {
        if (!inside(event.relatedTarget)) previousFocus = event.relatedTarget;
        keyboardInside = keyboard; update();
      });
      element.addEventListener('focusout', () => requestAnimationFrame(() => {
        keyboardInside = keyboard && inside(document.activeElement); update();
      }));
    }
    reveal.addEventListener('click', event => {
      clearTimeout(hideTimer);
      pointerInside = true;
      if (event.detail === 0) { keyboard = true; keyboardInside = true; firstControl()?.focus(); }
      update();
    });
    nav.addEventListener('click', event => {
      if (keyboard || !event.target.closest('[data-nav]')) return;
      // Free the new library's top controls immediately after selecting it.
      clearTimeout(hideTimer); pointerInside = false; keyboardInside = false; update();
    });
    document.addEventListener('pointerdown', event => {
      keyboard = false; keyboardInside = false;
      pointerInside = inside(event.target);
      clearTimeout(hideTimer); update();
    }, true);
    document.addEventListener('keydown', event => {
      if (event.key === 'Tab') {
        keyboard = true;
        if (inside(document.activeElement)) { keyboardInside = true; update(); }
      }
      if (event.key === 'F6' && !disabled() && !modalOpen()) {
        event.preventDefault(); keyboard = true; keyboardInside = true;
        previousFocus = document.activeElement;
        update(); firstControl()?.focus({ preventScroll: true });
      }
      if (event.key === 'Escape' && keyboardInside && inside(document.activeElement)) {
        event.preventDefault(); event.stopPropagation();
        keyboardInside = false; pointerInside = false;
        if (previousFocus?.isConnected && !inside(previousFocus)) previousFocus.focus({ preventScroll: true });
        else document.activeElement.blur();
        update();
      }
    }, true);
    window.addEventListener('blur', () => {
      clearTimeout(hideTimer); pointerInside = false; keyboardInside = false; update();
    });
    const observer = new MutationObserver(update);
    observer.observe(nav, { attributes: true, attributeFilter: ['class'] });
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    update();
  },
};
