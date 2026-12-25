'use strict';

window.SanctumBackground = {
  setup({ gateway, api, node, visible, openDialog, closeDialog }) {
    const themes = ['nocturne', 'ethereal'];
    const images = { nocturne: gateway.querySelector('.sanctum-keeper-current'), ethereal: gateway.querySelector('.sanctum-keeper-ethereal') };
    const defaults = Object.fromEntries(themes.map(theme => [theme, images[theme].getAttribute('src')]));
    const fills = {};
    for (const theme of themes) {
      const image = document.createElement('img');
      image.className = 'design-background-fill hidden'; image.alt = ''; image.setAttribute('aria-hidden', 'true');
      gateway.prepend(image); fills[theme] = image;
    }
    const homeShade = document.createElement('div');
    homeShade.className = 'design-home-image-shade hidden'; homeShade.setAttribute('aria-hidden', 'true'); gateway.append(homeShade);
    document.body.insertAdjacentHTML('beforeend', `
      <div id="design-background" class="design-backdrop hidden" data-design-dialog role="dialog" aria-modal="true" aria-labelledby="design-background-title">
        <section class="design-dialog">
          <button class="design-close" data-design-close aria-label="Close background editor">&#215;</button>
          <span class="design-eyebrow">Make it yours</span><h2 id="design-background-title">Home background</h2>
          <p id="design-background-description"></p>
          <div class="design-background-preview" tabindex="0" role="group" aria-label="Home background preview. Drag or use arrow keys to position the image.">
            <img id="design-background-preview-fill" class="design-preview-fill hidden" alt="">
            <img id="design-background-preview" alt="Home background preview">
            <div class="design-home-image-shade" aria-hidden="true"></div>
            <span class="design-pan-label">Drag to position</span>
          </div>
          <p id="design-background-resolution" class="design-background-resolution"></p>
          <div class="design-artwork-actions"><button id="design-background-choose" class="design-primary">Choose image</button><button id="design-background-reset">Restore default</button></div>
          <div class="design-background-framing">
            <label class="design-field">Framing<select id="design-background-fit"><option value="cover">Fill Home</option><option value="landscape">Keep the full image</option></select></label>
            <label class="design-field">Zoom <output id="design-background-zoom-value">100%</output><input id="design-background-zoom" type="range" min="100" max="300" step="1" value="100"></label>
            <label class="design-field design-background-shading">Text shading <output id="design-background-shade-value">30%</output><input id="design-background-shade" type="range" min="0" max="70" step="5" value="30"></label>
          </div>
          <p class="design-background-pan-help">Drag in any direction. Zoom adds room to move; Center image resets position and zoom.</p>
          <div class="design-background-rotate"><button id="design-background-center" class="design-secondary">Center image</button><button id="design-background-position" class="design-primary">Save changes</button></div>
          <details class="design-background-layout"><summary>Image quality</summary>
            <label class="design-field">Resolution<select id="design-background-quality"><option value="auto">Original resolution</option><option value="4k">Enlarge to a 4K long edge</option><option value="2x">Enlarge 2&#215;</option><option value="4x">Enlarge 4&#215;</option></select></label>
            <label class="design-field">Enlargement finish<select id="design-background-detail"><option value="natural">Natural detail</option><option value="crisp">Crisper edges</option><option value="soft">No sharpening</option></select></label>
            <p>The original stays untouched. Enlarging adds pixels, but cannot recreate detail missing from the source.</p>
          </details>
          <label class="design-check design-background-adapt"><input id="design-background-adapt" type="checkbox">Adapt theme to image</label>
          <p class="design-background-hint">Choose an image to build its palette.</p>
          <div id="design-palette-preview" class="design-palette-preview hidden"><div class="design-palette-swatches" aria-label="Generated palette"></div><div class="design-palette-sample"><small>YOUR IMAGE, YOUR SANCTUM</small><strong>A palette of your own.</strong><p>Readable colors, made for your collection.</p><span>Continue reading</span></div></div>
          <button id="design-background-apply" class="design-secondary">Apply theme</button>
          <p id="design-background-status" role="status" aria-live="polite"></p>
        </section>
      </div>`);
    const dialog = node('design-background');
    const panel = dialog.querySelector('.design-dialog');
    const footer = panel.querySelector('.design-background-rotate');
    const scroll = document.createElement('div'); scroll.className = 'design-background-scroll';
    for (const child of [...panel.children]) if (child !== footer && !child.matches('[data-design-close]')) scroll.append(child);
    panel.append(scroll, footer);
    const preview = dialog.querySelector('.design-background-preview');
    const previewImage = node('design-background-preview');
    const previewFill = node('design-background-preview-fill');
    const previewShade = preview.querySelector('.design-home-image-shade');
    const status = text => { node('design-background-status').textContent = text; };
    const activeTheme = () => document.documentElement.classList.contains('sanctum-theme-ethereal') ? 'ethereal' : 'nocturne';
    const initialLayout = () => ({ fit: 'cover', x: 50, y: 50, zoom: 1, rotation: 0, quality: 'auto', detail: 'natural', shade: .3 });
    let backgrounds = {}, editingTheme = activeTheme(), draft = initialLayout(), dirty = false, busy = false, pan = null, hold = null, generation = 0, backendError = '';
    const imageTheme = document.createElement('style'); imageTheme.id = 'design-image-theme'; document.head.append(imageTheme);
    const tokens = palette => Object.entries(palette?.tokens || {}).filter(([key, value]) =>
      /^--(?:design-(?:bg|surface|raised|ink|muted|line|accent|accent-ink|brass)|theme-(?:accent|bg|shade)-rgb)$/.test(key)
      && /^(?:#[\da-f]{6}|\d{1,3},\d{1,3},\d{1,3})$/i.test(value));
    const setSource = (image, value) => { if (value && image.getAttribute('src') !== value) image.src = value; };
    const sync = () => { void api.homeBackground?.sync?.({ mode: activeTheme() }).catch(() => {}); };
    const imageFrame = () => {
      const bounds = gateway.getBoundingClientRect();
      // The complete window header is an overlay, even while revealed.
      if (document.body.classList.contains('design-hover-navigation')) return { top: 0, width: bounds.width, height: Math.max(1, bounds.height) };
      // Fixed title/navigation bars obscure the top of the old background.
      // Frame inside the visible Home area instead of hiding part of the crop.
      let top = 0;
      for (const id of ['titlebar', 'design-nav']) {
        const bar = node(id);
        if (!bar || !bar.getClientRects().length) continue;
        const rect = bar.getBoundingClientRect();
        top = Math.max(top, rect.bottom - bounds.top);
      }
      top = Math.max(0, Math.min(Math.max(0, bounds.height - 1), top));
      return { top, width: bounds.width, height: Math.max(1, bounds.height - top) };
    };
    const updateHome = () => {
      const active = activeTheme();
      const frame = imageFrame();
      gateway.toggleAttribute('data-custom-background', Boolean(backgrounds[active]));
      homeShade.classList.toggle('hidden', !backgrounds[active]);
      homeShade.style.opacity = backgrounds.layout?.[active]?.shade ?? .3;
      homeShade.style.top = `${frame.top}px`;
      for (const theme of themes) {
        const custom = Boolean(backgrounds[theme]);
        const layout = backgrounds.layout?.[theme] || initialLayout();
        setSource(images[theme], backgrounds[theme] || defaults[theme]);
        images[theme].classList.toggle('custom-home-background', custom);
        images[theme].style.top = custom ? `${frame.top}px` : '';
        images[theme].style.height = custom ? `calc(100% - ${frame.top}px)` : '';
        images[theme].style.objectFit = custom && layout.fit === 'landscape' ? 'contain' : 'cover';
        images[theme].style.objectPosition = `${layout.x ?? 50}% ${layout.y ?? 50}%`;
        images[theme].style.transformOrigin = `${layout.x ?? 50}% ${layout.y ?? 50}%`;
        images[theme].style.transform = custom && layout.zoom > 1 ? `scale(${layout.zoom})` : custom ? 'none' : '';
        setSource(fills[theme], backgrounds.backdrops?.[theme]);
        fills[theme].style.top = `${frame.top}px`;
        fills[theme].style.height = `calc(100% - ${frame.top}px)`;
        fills[theme].classList.toggle('hidden', !custom || theme !== active || layout.fit !== 'landscape');
      }
    };
    const updatePreview = () => {
      const frame = imageFrame();
      preview.style.aspectRatio = String(frame.width > 0 ? frame.width / frame.height : innerWidth / innerHeight);
      preview.style.backgroundColor = getComputedStyle(gateway).backgroundColor;
      previewImage.style.objectFit = draft.fit === 'landscape' ? 'contain' : 'cover';
      previewImage.style.objectPosition = `${draft.x}% ${draft.y}%`;
      previewImage.style.transformOrigin = `${draft.x}% ${draft.y}%`;
      previewImage.style.transform = draft.zoom > 1 ? `scale(${draft.zoom})` : 'none';
      node('design-background-zoom').value = Math.round(draft.zoom * 100);
      node('design-background-zoom-value').value = `${Math.round(draft.zoom * 100)}%`;
      previewFill.classList.toggle('hidden', draft.fit !== 'landscape' || !backgrounds.backdrops?.[editingTheme]);
      previewShade.style.opacity = backgrounds[editingTheme] ? draft.shade : 0;
      preview.querySelector('.design-pan-label').classList.toggle('hidden', !backgrounds[editingTheme]);
      node('design-background-shade-value').value = `${Math.round(draft.shade * 100)}%`;
    };
    const updateControls = () => {
      const available = Boolean(backgrounds[editingTheme]);
      for (const id of ['choose', 'reset', 'fit', 'shade', 'zoom', 'center', 'position', 'quality', 'detail', 'adapt', 'apply']) {
        node(`design-background-${id}`).disabled = busy || (id !== 'choose' && !available) || (id === 'position' && !dirty);
      }
      dialog.setAttribute('aria-busy', String(busy));
      const layout = backgrounds.layout?.[editingTheme];
      node('design-background-resolution').textContent = layout?.sourceWidth
        ? `Source ${layout.sourceWidth} × ${layout.sourceHeight} · Display ${layout.width} × ${layout.height}${layout.scale > 1.01 ? ` · Enlarged ${layout.scale.toFixed(1)}×` : ' · Original detail'}`
        : 'Your preview follows the Home window. Choose a JPG, PNG, or WebP image.';
      const appearance = backgrounds.appearance?.[editingTheme];
      node('design-palette-preview').classList.toggle('hidden', !appearance?.palette);
      dialog.querySelector('.design-background-hint').textContent = appearance?.palette ? 'Preview the palette below, then apply it.' : 'Choose an image to build its palette.';
      if (!appearance?.palette) return;
      const fallback = editingTheme === 'ethereal'
        ? { '--design-bg': '#f0f4f8', '--design-surface': '#fbfcfe', '--design-ink': '#102e51', '--design-muted': '#50647a', '--design-accent': '#286195', '--design-accent-ink': '#ffffff', '--design-brass': '#286195' }
        : { '--design-bg': '#121313', '--design-surface': '#1b1c1b', '--design-ink': '#f0eade', '--design-muted': '#b5b0a5', '--design-accent': '#b8474f', '--design-accent-ink': '#ffffff', '--design-brass': '#d87880' };
      const colors = node('design-background-adapt').checked ? Object.fromEntries(tokens(appearance.palette)) : fallback;
      const sample = node('design-palette-preview');
      for (const [key, value] of Object.entries(colors)) sample.style.setProperty(key.replace('--design-', '--sample-'), value);
      sample.querySelector('.design-palette-swatches').replaceChildren(...['bg', 'surface', 'ink', 'accent', 'brass'].map(name => {
        const swatch = document.createElement('span'); swatch.style.background = colors[`--design-${name}`]; swatch.title = name; return swatch;
      }));
    };
    const loadDraft = () => {
      draft = { ...initialLayout(), ...backgrounds.layout?.[editingTheme] }; dirty = false;
      for (const key of ['fit', 'quality', 'detail']) node(`design-background-${key}`).value = draft[key];
      node('design-background-shade').value = Math.round(draft.shade * 100);
      node('design-background-adapt').checked = Boolean(backgrounds.appearance?.[editingTheme]?.enabled);
      setSource(previewImage, backgrounds[editingTheme] || defaults[editingTheme]);
      setSource(previewFill, backgrounds.backdrops?.[editingTheme]);
      updatePreview(); updateControls();
    };
    const apply = async values => {
      if (values?.error) throw new Error(values.error);
      const request = ++generation;
      await Promise.all(themes.filter(theme => values?.[theme]).map(async theme => {
        const image = new Image(); image.src = values[theme]; await image.decode();
      }));
      if (request !== generation) return;
      backgrounds = values || {};
      imageTheme.textContent = themes.map(theme => {
        const appearance = backgrounds.appearance?.[theme];
        const enabled = Boolean(appearance?.enabled && appearance.palette);
        document.documentElement.toggleAttribute(`data-image-${theme}`, enabled);
        return enabled ? `${theme === 'ethereal' ? 'html.sanctum-theme-ethereal' : 'html:not(.sanctum-theme-ethereal)'}{${tokens(appearance.palette).map(([key, value]) => `${key}:${value}`).join(';')}}` : '';
      }).join('');
      updateHome(); loadDraft(); sync();
    };
    const changed = () => { dirty = true; updatePreview(); updateControls(); status('Preview changes. Save changes to keep them.'); };
    const perform = async (work, progress, success) => {
      if (busy) return;
      busy = true; updateControls(); status(progress);
      try {
        const result = await work();
        if (result?.canceled) { status('Current background kept.'); return; }
        if (result?.error) throw new Error(result.error);
        await apply(result.backgrounds); backendError = ''; status(success);
      } catch (error) { status(error.message || 'Could not update the background. Your previous image is safe.'); }
      finally { busy = false; updateControls(); }
    };
    node('design-background-choose').onclick = () => {
      const theme = editingTheme;
      void perform(() => api.homeBackground.choose({ theme }), 'Preparing your image…', 'Background saved.');
    };
    node('design-background-reset').onclick = () => {
      const theme = editingTheme;
      void perform(() => api.homeBackground.set({ theme, reset: true }), 'Restoring background…', 'Default background restored.');
    };
    node('design-background-position').onclick = () => {
      const values = { theme: editingTheme, fit: draft.fit, rotation: draft.rotation, x: draft.x, y: draft.y, zoom: draft.zoom, quality: draft.quality, detail: draft.detail, shade: draft.shade };
      void perform(() => api.homeBackground.layout(values), 'Saving background…', 'Image layout saved.');
    };
    for (const key of ['fit', 'quality', 'detail']) node(`design-background-${key}`).onchange = event => { draft[key] = event.target.value; changed(); };
    node('design-background-shade').oninput = event => { draft.shade = Number(event.target.value) / 100; changed(); };
    node('design-background-zoom').oninput = event => { draft.zoom = Number(event.target.value) / 100; changed(); };
    node('design-background-center').onclick = () => { draft.x = 50; draft.y = 50; draft.zoom = 1; changed(); };
    node('design-background-adapt').onchange = updateControls;
    node('design-background-apply').onclick = () => {
      const values = { theme: editingTheme, enabled: node('design-background-adapt').checked };
      void perform(() => api.homeBackground.appearance(values), 'Applying image palette…', values.enabled ? 'Image theme applied.' : 'Original theme restored.');
    };
    preview.addEventListener('pointerdown', event => {
      if (event.button !== 0 || busy || !backgrounds[editingTheme] || !previewImage.naturalWidth) return;
      event.preventDefault(); preview.focus(); preview.setPointerCapture(event.pointerId);
      pan = { id: event.pointerId, x: event.clientX, y: event.clientY, position: { x: draft.x, y: draft.y, zoom: draft.zoom } };
    });
    preview.addEventListener('pointermove', event => {
      if (!pan || event.pointerId !== pan.id) return;
      const bounds = preview.getBoundingClientRect();
      const base = (draft.fit === 'landscape' ? Math.min : Math.max)(bounds.width / previewImage.naturalWidth, bounds.height / previewImage.naturalHeight);
      // A width-fitted image has no horizontal crop to move. A deliberate drag
      // opens a small crop margin, rather than silently ignoring that axis.
      const dx = event.clientX - pan.x, dy = event.clientY - pan.y;
      if (Math.abs(dx) > 3 && Math.abs(bounds.width - previewImage.naturalWidth * base * draft.zoom) < 1) draft.zoom = Math.min(3, Math.max(draft.zoom, (bounds.width * 1.2) / (previewImage.naturalWidth * base)));
      if (Math.abs(dy) > 3 && Math.abs(bounds.height - previewImage.naturalHeight * base * draft.zoom) < 1) draft.zoom = Math.min(3, Math.max(draft.zoom, (bounds.height * 1.2) / (previewImage.naturalHeight * base)));
      const scale = base * draft.zoom;
      const spaceX = bounds.width - previewImage.naturalWidth * scale, spaceY = bounds.height - previewImage.naturalHeight * scale;
      if (Math.abs(spaceX) > 1) draft.x = Math.max(0, Math.min(100, pan.position.x + (event.clientX - pan.x) / spaceX * 100));
      if (Math.abs(spaceY) > 1) draft.y = Math.max(0, Math.min(100, pan.position.y + (event.clientY - pan.y) / spaceY * 100));
      changed();
    });
    preview.addEventListener('pointerup', () => { pan = null; });
    preview.addEventListener('pointercancel', () => { if (pan) { Object.assign(draft, pan.position); pan = null; updatePreview(); } });
    preview.addEventListener('lostpointercapture', () => { pan = null; });
    preview.addEventListener('keydown', event => {
      if (busy || !backgrounds[editingTheme] || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      const axis = ['ArrowLeft', 'ArrowRight'].includes(event.key) ? 'x' : 'y';
      const bounds = preview.getBoundingClientRect();
      const base = (draft.fit === 'landscape' ? Math.min : Math.max)(bounds.width / previewImage.naturalWidth, bounds.height / previewImage.naturalHeight);
      let scale = base * draft.zoom;
      let space = axis === 'x' ? bounds.width - previewImage.naturalWidth * scale : bounds.height - previewImage.naturalHeight * scale;
      if (Math.abs(space) < 1) {
        draft.zoom = Math.min(3, draft.zoom * 1.2); scale = base * draft.zoom;
        space = axis === 'x' ? bounds.width - previewImage.naturalWidth * scale : bounds.height - previewImage.naturalHeight * scale;
      }
      draft[axis] = Math.max(0, Math.min(100, draft[axis] + (['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1) * Math.sign(space) * (event.shiftKey ? 10 : 2)));
      changed();
    });
    const openEditor = () => {
      editingTheme = activeTheme(); loadDraft();
      node('design-background-description').textContent = `Your ${editingTheme === 'ethereal' ? 'Ethereal' : 'Nocturne'} image, framed exactly as it appears on Home. The other theme stays separate.`;
      status(backendError); openDialog('design-background'); updatePreview();
    };
    dialog.querySelector('[data-design-close]').onclick = () => closeDialog('design-background');
    dialog.addEventListener('click', event => { if (event.target === dialog) closeDialog('design-background'); });
    const eligible = target => visible(gateway) && target.closest('#sanctum-gateway') && !target.closest('button,a,input,select,textarea,[role="button"],nav') && !document.querySelector('[data-design-dialog]:not(.hidden),.modal-backdrop:not(.hidden)');
    const cancelHold = () => { clearTimeout(hold?.timer); hold = null; };
    gateway.addEventListener('pointerdown', event => {
      if (event.button !== 2 || !eligible(event.target)) return;
      cancelHold(); hold = { x: event.clientX, y: event.clientY, timer: setTimeout(() => { hold = null; if (visible(gateway)) openEditor(); }, 600) };
    });
    gateway.addEventListener('contextmenu', event => { if (eligible(event.target) || visible(dialog)) event.preventDefault(); });
    document.addEventListener('pointermove', event => { if (hold && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > 8) cancelHold(); });
    for (const event of ['pointerup', 'pointercancel']) document.addEventListener(event, cancelHold);
    window.addEventListener('blur', cancelHold);
    document.addEventListener('keydown', event => { if (event.key === 'Escape') cancelHold(); });
    const resize = new ResizeObserver(() => { updateHome(); updatePreview(); });
    for (const element of [gateway, node('titlebar'), node('design-nav')]) if (element) resize.observe(element);
    new MutationObserver(() => { updateHome(); sync(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    updateControls();
    void api.homeBackground.get().then(apply).catch(error => {
      backendError = error.message || 'Could not load the saved background.';
      if (visible(dialog)) status(backendError);
    });
  },
};
