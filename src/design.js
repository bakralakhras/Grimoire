'use strict';

// Shared navigation and library presentation. Media operations stay in the renderer.
window.SanctumDesign = (() => {
  const realmIds = { books: 'archive', audiobooks: 'echo', manhwa: 'manhwa' };
  const labels = { books: 'Books', audiobooks: 'Audio', manhwa: 'Manhwa' };
  const state = { ready: false, active: 'home', syncing: false, sync: 'idle', syncDetail: '', meta: new Map(), pendingMeta: new Set(), query: {}, filters: {}, sorts: {}, views: {}, collections: {}, selection: null, startup: false };
  const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(`sanctum-design-${key}`)) ?? fallback; } catch { return fallback; } };
  const write = (key, value) => localStorage.setItem(`sanctum-design-${key}`, JSON.stringify(value));
  const node = id => document.getElementById(id);
  const visible = el => Boolean(el && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
  const h = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const isBook = book => SanctumMedia.inferMediaKind(book) === 'book';
  const prefKey = () => authUser?.id || 'local';
  const recent = () => read(`recent-${prefKey()}`, {});
  const kindItems = kind => kind === 'manhwa' ? MANHWA.library : S.books.filter(b => kind === 'books' ? isBook(b) : SanctumMedia.inferMediaKind(b) === 'audiobook');
  const cover = (kind, item, slot = 'cover') => mediaArtworkUrl(item, slot);
  function progress(kind, item) {
    if (kind === 'books') return Math.max(0, Math.min(1, Number(state.meta.get(String(item.id))?.percentage ?? item.readingPosition?.percentage) || 0));
    if (kind === 'audiobooks') return bookProgress(item);
    const chapters = item.chapters || [], saved = MANHWA.readerStateCache.get(item.id) || {};
    const complete = chapters.filter(c => saved.chapters?.[c.id]?.completed).length;
    const current = saved.currentChapterId && !saved.chapters?.[saved.currentChapterId]?.completed ? .5 : 0;
    return chapters.length ? Math.min(1, (complete + current) / chapters.length) : 0;
  }
  function availability(kind, item) {
    if (kind === 'manhwa') {
      const count = item.chapters.filter(c => c.downloaded).length;
      return count ? `${count} chapters downloaded` : 'Available online';
    }
    if (item.cloudSyncError) return 'Saved on device · Sync needs attention';
    if (item.isCloudOnly && !item.downloadedLocally) return 'Available online';
    if (kind === 'books' ? item.epubPath : item.downloadedLocally || item.chapters?.some(c => c.filepath && !/^https?:/.test(c.filepath))) return 'Saved on this device';
    return 'Available online';
  }
  function lastUsed(kind, item) { return recent()[`${kind}:${item.id}`] || item.playback?.updatedAt || state.meta.get(String(item.id))?.updatedAt || ''; }
  function detail(kind, item) {
    const p = progress(kind, item);
    if (kind === 'manhwa') { const t = manhwaReadingTrack(item); return `${t.current} of ${t.total} chapters${item.hasNewChapters ? ` · ${item.newChapterCount || 1} new` : ''}`; }
    if (p >= .995) return 'Finished';
    if (kind === 'audiobooks') {
      const total = (item.chapters || []).reduce((sum, c) => sum + (Number(c.duration) || 0), 0);
      if (p <= 0) return `${item.chapters.length} chapters · Not started`;
      const seconds = Math.max(0, total * (1 - p));
      const hours = Math.floor(seconds / 3600);
      const minutes = Math.max(1, Math.round((seconds % 3600) / 60));
      const remaining = hours ? `${hours}h ${minutes}m` : `${minutes}m`;
      return p < .01 ? `Just started · ${remaining} left` : `${Math.round(p * 100)}% listened · ${remaining} left`;
    }
    return p > 0 ? `${Math.round(p * 100)}% read` : 'Not started';
  }
  function remember(kind, item) { const values = recent(); values[`${kind}:${item.id}`] = new Date().toISOString(); write(`recent-${prefKey()}`, values); }
  function sorted(kind, items) {
    const query = (state.query[kind] || '').trim();
    const filter = state.filters[kind] || 'all';
    const collection = S.collections.find(c => c.id === state.collections[kind]);
    return items.filter(item => {
      if (query && !matchesSearchRecord([item.title, item.author, item.narrator, item.series, ...(item.tags || [])], query)) return false;
      const p = progress(kind, item);
      if (filter === 'reading' && !(p > 0 && p < .995)) return false;
      if (filter === 'unread' && p > 0) return false;
      if (filter === 'finished' && p < .995) return false;
      if (filter === 'favorites' && !item.favorite) return false;
      if (filter === 'downloaded' && availability(kind, item) === 'Available online') return false;
      if (collection && !collection.bookIds?.includes(item.id)) return false;
      return true;
    }).sort((a, b) => {
      const sort = state.sorts[kind] || 'recent';
      if (sort === 'title') return (a.title || '').localeCompare(b.title || '');
      if (sort === 'author') return (a.author || a.narrator || '').localeCompare(b.author || b.narrator || '') || (a.title || '').localeCompare(b.title || '');
      return String(lastUsed(kind, b) || b.addedAt || '').localeCompare(String(lastUsed(kind, a) || a.addedAt || ''));
    });
  }
  function refresh() {
    if (!state.ready) return;
    if (visible(node('archive-realm'))) renderArchiveRealm();
    if (visible(node('echo-realm'))) renderEchoCollection();
    if (visible(node('manhwa-realm'))) renderManhwaWall();
    renderContinue();
  }
  async function hydrateBooks() {
    const books = kindItems('books').filter(b => !state.meta.has(String(b.id)) && !state.pendingMeta.has(String(b.id)));
    for (const book of books) state.pendingMeta.add(String(book.id));
    await Promise.all(books.map(async book => {
      try { state.meta.set(String(book.id), (await api.epub.getReadingPos({ bookId: book.id })) || {}); }
      catch { state.meta.set(String(book.id), {}); }
      finally { state.pendingMeta.delete(String(book.id)); }
    }));
    if (books.length) refresh();
  }
  function actionLabel(kind, item) { return `${progress(kind, item) > 0 && progress(kind, item) < .995 ? 'Resume' : kind === 'audiobooks' ? 'Listen' : 'Read'}`; }
  async function openItem(kind, item) {
    closeDialog('design-detail');
    closeDialog('design-search');
    await navigate(kind);
    remember(kind, item);
    if (kind === 'books') await openSanctumReader(item);
    else if (kind === 'audiobooks') await openEchoBook(item.id);
    else { await openManhwaDetail(item.id); await resumeManhwa(); }
    syncShell();
  }
  function card(kind, item) {
    const src = cover(kind, item, state.views[kind] === 'list' ? 'list' : 'cover'); const p = progress(kind, item);
    return `<article class="library-card" data-item="${h(item.id)}"><button class="library-cover" data-detail aria-label="Details for ${h(item.title)}">${src ? `<img src="${h(src)}" alt="" loading="lazy">` : `<span class="library-cover-fallback">${h(item.title)}</span>`}</button><div class="library-card-copy"><button class="library-title" data-detail>${h(item.title || 'Untitled')}</button><p>${h(item.author || item.narrator || (kind === 'manhwa' ? item.artist : '') || '')}</p><span class="library-progress-label">${h(detail(kind, item))}</span><progress max="1" value="${p}" aria-label="${h(item.title)} progress"></progress><small class="library-availability" title="${h(availability(kind, item))}">${h(availability(kind, item).split(/\s[\u00b7]\s/)[0])}${item.cloudSyncError ? '<span class="library-sync-indicator" aria-label="Sync needs attention" title="Sync needs attention"></span>' : ''}</small><div class="library-card-actions"><button class="design-primary" data-open>${actionLabel(kind, item)} <span aria-hidden="true">↗</span></button>${kind !== 'manhwa' ? `<button class="library-favorite" data-favorite aria-pressed="${Boolean(item.favorite)}" aria-label="${item.favorite ? 'Remove from' : 'Add to'} favorites">${item.favorite ? '★' : '☆'}</button>` : ''}<button data-menu aria-haspopup="menu" aria-expanded="false" aria-label="More options for ${h(item.title)}">···</button></div></div></article>`;
  }
  function bindCards(host, kind, items) {
    host.onclick = async event => {
      const el = event.target.closest('[data-item]'); if (!el) return;
      const item = items.find(b => String(b.id) === el.dataset.item); if (!item) return;
      if (event.target.closest('[data-open]')) await openItem(kind, item);
      else if (event.target.closest('[data-favorite]')) { await setFavorite(item.id, !item.favorite); refresh(); }
      else if (event.target.closest('[data-menu]')) { event.stopPropagation(); itemOptions(kind, item, event.target.closest('[data-menu]')); }
      else if (kind === 'manhwa') await openManhwaDetail(item.id);
      else showDetails(kind, item);
    };
  }
  let activeOptions = null;
  function closeItemOptions(restoreFocus = false) {
    node('design-item-menu')?.classList.add('hidden');
    const trigger = activeOptions?.trigger;
    trigger?.setAttribute('aria-expanded', 'false');
    activeOptions = null;
    if (restoreFocus && trigger?.isConnected) trigger.focus();
  }
  function itemOptions(kind, item, trigger) {
    if (activeOptions?.trigger === trigger) { closeItemOptions(true); return; }
    closeItemOptions();
    hideContextMenu();
    if (!node('design-item-menu')) {
      document.body.insertAdjacentHTML('beforeend', '<div id="design-item-menu" class="design-item-menu hidden" role="menu"><div class="design-item-menu-heading" aria-hidden="true"></div><div data-item-actions></div></div>');
      document.addEventListener('pointerdown', event => {
        if (activeOptions && !node('design-item-menu').contains(event.target) && !activeOptions.trigger.contains(event.target)) closeItemOptions();
      });
      document.addEventListener('keydown', event => {
        if (!activeOptions) return;
        const menu = node('design-item-menu');
        const buttons = [...menu.querySelectorAll('[role="menuitem"]')];
        if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); closeItemOptions(true); }
        else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
          event.preventDefault();
          const index = buttons.indexOf(document.activeElement);
          buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length]?.focus();
        } else if (event.key === 'Tab') closeItemOptions();
      }, true);
      window.addEventListener('resize', () => closeItemOptions());
      document.addEventListener('scroll', event => {
        if (activeOptions && !node('design-item-menu').contains(event.target)) closeItemOptions();
      }, true);
    }
    const menu = node('design-item-menu');
    const actions = [ ['open', actionLabel(kind, item)], ['details', 'View details'], ['artwork', 'Edit cover art'] ];
    if (kind !== 'manhwa' && !item.isCatalog) {
      actions.push(['rename', 'Rename title'], ['author', 'Edit author'], ['description', 'Edit description'], ['favorite', item.favorite ? 'Remove from favorites' : 'Add to favorites']);
    }
    if (kind === 'audiobooks') {
      const audioBook=findLocalLibraryTwin(item)||item;
      if(bookHasProcessableAudio(audioBook)&&audioBook.chapters.length===1)actions.push(['split','Split into chapters']);
      actions.push(['transcribe','Transcribe audio'],['transcript','View transcript'],['smart-sync','Smart sync'],['attach-epub','Attach EPUB'],['reset-progress','Reset progress']);
      if(bookHasLocalAudio(audioBook))actions.push(['reimport','Rescan audio folder']);
    }
    actions.push(['delete', 'Delete from library']);
    menu.querySelector('.design-item-menu-heading').textContent = item.title || 'Untitled';
    menu.setAttribute('aria-label', 'Options for ' + (item.title || 'Untitled'));
    menu.querySelector('[data-item-actions]').innerHTML = actions.map(([action, label]) => '<button type="button" role="menuitem" data-item-action="' + action + '"' + (action === 'delete' ? ' class="design-item-menu-delete"' : '') + '>' + h(label) + '</button>').join('');
    menu.onclick = async event => {
      const action = event.target.closest('[data-item-action]')?.dataset.itemAction;
      if (!action) return;
      closeItemOptions(true);
      if (action === 'open') await openItem(kind, item);
      else if (action === 'details') kind === 'manhwa' ? await openManhwaDetail(item.id) : showDetails(kind, item);
      else if (action === 'artwork') editArtwork(kind, item);
      else if (action === 'favorite') { await setFavorite(item.id, !item.favorite); refresh(); }
      else if (kind === 'manhwa' && action === 'delete') {
        try { await removeManhwaFromLibrary(item.id); }
        catch (error) { alert(error.message || 'Could not delete this series.'); }
      } else {
        await showContextMenu({ preventDefault() {}, clientX: 0, clientY: 0 }, item.id, { archive: kind === 'books', echo: kind === 'audiobooks' });
        hideContextMenu();
        if(action==='reset-progress')await resetBookProgress(item.id);
        else node(({ rename: 'ctx-rename', author: 'ctx-edit-author', description: 'ctx-edit-description', split: 'ctx-split', transcribe:'ctx-transcribe',transcript:'ctx-view-transcript','smart-sync':'ctx-smart-sync',reimport:'ctx-reimport','attach-epub':'ctx-attach-epub',delete: 'ctx-delete' })[action])?.click();
      }
    };
    activeOptions = { trigger };
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-controls', 'design-item-menu');
    trigger.setAttribute('aria-expanded', 'true');
    menu.classList.remove('hidden');
    const bounds = trigger.getBoundingClientRect();
    const gap = 8;
    const left = Math.max(gap, Math.min(bounds.right - menu.offsetWidth, innerWidth - menu.offsetWidth - gap));
    const below = bounds.bottom + gap;
    const top = below + menu.offsetHeight <= innerHeight - gap ? below : Math.max(gap, bounds.top - menu.offsetHeight - gap);
    menu.style.left = left + 'px'; menu.style.top = top + 'px';
    menu.querySelector('[role="menuitem"]')?.focus();
  }
  function library(kind) {
    if (!state.ready) return false;
    const realm = node(`${realmIds[kind]}-realm`), items = sorted(kind, kindItems(kind));
    const view = state.views[kind] || 'covers';
    realm.dataset.libraryView = view;
    const host = node(`design-library-${kind}`);
    const toolbar = node(`design-toolbar-${kind}`);
    const collectionSelect = toolbar.querySelector('[data-collection]');
    if (collectionSelect) {
      const value = state.collections[kind] || '';
      collectionSelect.innerHTML = '<option value="">All collections</option>' + S.collections.filter(c => c.mediaKind === (kind === 'books' ? 'book' : 'audiobook')).map(c => `<option value="${h(c.id)}">${h(c.name)}</option>`).join('');
      collectionSelect.value = value;
    }
    const indicator = toolbar.querySelector('[data-filter-indicator]');
    if (indicator) indicator.textContent = (state.filters[kind] && state.filters[kind] !== 'all') || state.collections[kind] ? '\u2022' : '';
    toolbar.querySelector('[data-count]').textContent = `${items.length} ${kind === 'books' ? (items.length === 1 ? 'book' : 'books') : kind === 'audiobooks' ? (items.length === 1 ? 'audiobook' : 'audiobooks') : 'series'}`;
    if (kind === 'books') node('archive-progress-count').textContent = `${items.filter(item=>progress(kind,item)>0&&progress(kind,item)<.995).length} IN PROGRESS`;
    host.className = `design-library library-${view}`;
    const legacy = view === 'shelf' || view === 'gallery';
    host.classList.toggle('hidden', legacy);
    if (legacy) return false;
    const filtered = Boolean(state.query[kind] || (state.filters[kind] && state.filters[kind] !== 'all') || state.collections[kind]);
    host.innerHTML = items.length ? items.map(item => card(kind, item)).join('') : `<div class="design-empty"><span class="design-eyebrow">${filtered ? 'No matches' : 'Your collection starts here'}</span><h2>${filtered ? 'Nothing matches those filters.' : 'The shelves are waiting.'}</h2><p>${filtered ? 'Try a different title, author, or filter.' : `Add your first ${kind === 'books' ? 'book' : kind === 'audiobooks' ? 'audiobook' : 'series'} to make this space yours.`}</p><button class="design-primary" data-empty-action>${filtered ? 'Clear filters' : kind === 'books' ? 'Add your first book' : kind === 'audiobooks' ? 'Add audio' : 'Discover a series'}</button></div>`;
    bindCards(host, kind, items);
    host.querySelector('[data-empty-action]')?.addEventListener('click', () => {
      if (filtered) { state.query[kind] = ''; state.filters[kind] = 'all'; state.collections[kind] = ''; toolbar.querySelector('input').value = ''; toolbar.querySelector('[data-filter]').value = 'all'; refresh(); }
      else node(kind === 'books' ? 'archive-add-book' : kind === 'audiobooks' ? 'echo-add-audio' : 'manhwa-acquire').click();
    });
    return true;
  }
  function showDetails(kind, item) {
    const src = cover(kind, item);
    node('design-detail-content').innerHTML = `${src ? `<img class="design-detail-cover" src="${h(src)}" alt="">` : ''}<div><span class="design-eyebrow">${labels[kind]}</span><h2 id="design-detail-title">${h(item.title)}</h2><p>${h(item.author || 'Unknown author')}${item.narrator ? ` · Narrated by ${h(item.narrator)}` : ''}</p><p>${h(detail(kind, item))}</p><p>${h(availability(kind, item))}</p>${item.description ? `<p class="design-description">${h(item.description)}</p>` : ''}<div class="design-detail-actions"><button class="design-primary" id="design-detail-open">${actionLabel(kind, item)}</button><button class="design-secondary" id="design-detail-artwork">Edit cover art</button></div></div>`;
    node('design-detail-artwork').onclick = () => editArtwork(kind, item);
    node('design-detail-open').onclick = () => openItem(kind, item);
    openDialog('design-detail');
  }
  async function navigate(kind) {
    if (!['home', ...Object.keys(realmIds)].includes(kind)) return;
    if (visible(node('reading-chamber'))) closeSanctumReader();
    if (visible(node('echo-player'))) closeEchoPlayer();
    if (visible(node('manhwa-reader'))) closeManhwaReader();
    ['archive-realm', 'echo-realm', 'manhwa-realm', 'screen-realm', 'body', 'player-bar', 'manhwa-detail'].forEach(id => node(id)?.classList.add('hidden'));
    document.body.classList.remove('sanctum-archive','sanctum-echo','sanctum-manhwa','sanctum-reading','sanctum-echo-player','sanctum-screen');
    node('sanctum-gateway').classList.remove('gateway-exit');
    node('sanctum-gateway').classList.toggle('hidden', kind !== 'home');
    state.active = kind;
    if (kind !== 'home') {
      write('last-library', kind);
      document.body.dataset.sanctumMedia = kind;
      node(`${realmIds[kind]}-realm`).classList.remove('hidden');
      document.body.classList.add(`sanctum-${realmIds[kind]}`);
      if (kind === 'manhwa') await enterManhwaRealm(); else { await loadLibrary(); kind === 'books' ? renderArchiveRealm() : renderEchoCollection(); }
    }
    syncShell();
  }
  function renderContinue() {
    if (!state.ready) return;
    const entries = Object.keys(realmIds).flatMap(kind => kindItems(kind).map(item => ({ kind, item, time: lastUsed(kind,item), p: progress(kind,item) })))
      .filter(e => (e.p > 0 || e.time) && e.p < .995).sort((a,b) => String(b.time).localeCompare(String(a.time))).slice(0,3);
    const host = node('design-continue');
    host.classList.toggle('hidden', entries.length === 0);
    host.innerHTML = entries.length ? '<span class="design-eyebrow">Continue your stories</span><div class="design-continue-cards">' + entries.map(({kind,item,p}) => {
      const image = cover(kind, item);
      return '<button data-continue="' + h(item.id) + '" data-kind="' + kind + '"><span class="continue-artwork">' + (image ? '<img src="' + h(image) + '" alt="">' : '<span aria-hidden="true">S</span>') + '</span><span class="continue-copy"><span class="continue-kind">' + labels[kind] + ' &middot; ' + Math.round(p * 100) + '%</span><strong>' + h(item.title) + '</strong><progress max="1" value="' + p + '" aria-label="' + h(item.title) + ' progress"></progress><b>' + actionLabel(kind,item) + ' <span aria-hidden="true">&#8599;</span></b></span></button>';
    }).join('') + '</div>' : '';

    host.querySelectorAll('[data-continue]').forEach(el => el.onclick = () => { const e = entries.find(e => String(e.item.id) === el.dataset.continue && e.kind === el.dataset.kind); if(e) openItem(e.kind,e.item); });
  }
  function miniPlayer() {
    if (!state.ready) return;
    const host=node('design-mini-player');
    const showPlayer=Boolean(S.currentBook?.chapters?.length) && !visible(node('echo-player')) && !visible(node('auth-overlay'));
    host.classList.toggle('hidden', !showPlayer);document.body.classList.toggle('has-mini-player',showPlayer);
    if(!showPlayer)return;
    node('design-mini-title').textContent=S.currentBook.title;
    const position=PlaybackController.getSnapshot();
    node('design-mini-chapter').textContent=`${S.currentBook.chapters[S.chapterIndex]?.title || 'Audiobook'} · ${fmt(position.chapterPosition)} / ${fmt(position.chapterDuration)}`;
    node('design-mini-play').textContent=audio.paused?'▶':'Ⅱ';node('design-mini-play').setAttribute('aria-label',audio.paused?'Play':'Pause');
    node('design-mini-progress').value=position.chapterDuration>0?position.chapterPosition/position.chapterDuration:0;
  }
  function syncShell() {
    if(!state.ready)return;
    const reading=visible(node('reading-chamber'))||visible(node('echo-player'))||visible(node('manhwa-reader'));
    const auth=visible(node('auth-overlay'));
    node('design-nav').classList.toggle('hidden',reading||auth);
    document.body.classList.toggle('design-reading',reading);
    let active='home';for(const kind of Object.keys(realmIds))if(visible(node(`${realmIds[kind]}-realm`)))active=kind;
    state.active=active;
    if(active!=='home')write('last-library',active);
    node('design-nav').querySelectorAll('[data-nav]').forEach(b=>{b.setAttribute('aria-current',b.dataset.nav===active?'page':'false');});
    const light=document.documentElement.classList.contains('sanctum-theme-ethereal');
    node('design-appearance').textContent=light?'Ethereal':'Nocturne';
    node('design-appearance').setAttribute('aria-label',`Appearance: ${light?'Ethereal':'Nocturne'}. Change theme`);
    miniPlayer();
  }
  function openDialog(id){ node(id).classList.remove('hidden'); }
  function closeDialog(id){ node(id)?.classList.add('hidden'); }
  function setupDialogs() {
    document.querySelectorAll('.archive-import-backdrop,.manhwa-detail').forEach(dialog => document.body.appendChild(dialog));
    let current=null, lastFocused=null; const returns=new WeakMap();
    const focusable=el=>[...el.querySelectorAll('button,input,select,textarea,a[href],[tabindex]')].filter(e=>!e.disabled&&e.tabIndex>=0&&visible(e));
    const candidates=()=>[...document.querySelectorAll('[data-design-dialog],.archive-import-backdrop,.manhwa-detail,.modal-overlay,.modal-backdrop,#collection-manage-modal,#reading-image-modal')].filter(visible);
    const update=()=>{
      const all=candidates();const next=all.at(-1)||null;if(next===current)return;
      if(current&&!all.includes(current)){const back=returns.get(current);if(visible(back))back.focus();}
      current=next;
      if(current){returns.set(current,lastFocused);current.setAttribute('role','dialog');current.setAttribute('aria-modal','true');if(!current.contains(document.activeElement))focusable(current)[0]?.focus();}
    };
    document.addEventListener('focusin',e=>{if(!current)lastFocused=e.target;});
    document.addEventListener('keydown',e=>{
      update();if(!current)return;
      if(e.key==='Escape'){
        const close=current.querySelector('[data-design-close],.archive-import-close,#reading-image-close,#collection-manage-close,.modal-close');
        if(close){e.preventDefault();e.stopImmediatePropagation();close.click();}
      } else if(e.key==='Tab') {
        const els=focusable(current);if(!els.length){e.preventDefault();return;}
        const first=els[0],last=els.at(-1);
        if(!current.contains(document.activeElement)||(e.shiftKey&&document.activeElement===first)||(!e.shiftKey&&document.activeElement===last)){e.preventDefault();(e.shiftKey?last:first).focus();}
      }
    },true);
    let queued=false;new MutationObserver(()=>{if(queued)return;queued=true;requestAnimationFrame(()=>{queued=false;update();syncShell();});}).observe(document.body,{subtree:true,attributes:true,attributeFilter:['class']});
    document.querySelectorAll('[data-design-close]').forEach(b=>b.onclick=()=>closeDialog(b.closest('[data-design-dialog]').id));
    document.querySelectorAll('[data-design-dialog]').forEach(el=>el.addEventListener('click',e=>{if(e.target===el)closeDialog(el.id);}));
  }
  function setupAccount() {
    for (const [id, label] of [['auth-email', 'Email'], ['auth-username', 'Username'], ['auth-password', 'Password']]) {
      const input = node(id); const wrapper = document.createElement('label'); wrapper.className = 'design-auth-label';
      input.before(wrapper); wrapper.append(label, input);
    }
    node('auth-password').parentElement.insertAdjacentHTML('afterend', '<div class="design-password-actions"><button id="design-show-password" type="button" aria-pressed="false">Show password</button><button id="design-forgot-password" type="button">Forgot password?</button></div>');
    node('design-show-password').onclick = event => { const input=node('auth-password');input.type=input.type==='password'?'text':'password';event.target.textContent=input.type==='text'?'Hide password':'Show password';event.target.setAttribute('aria-pressed',String(input.type==='text')); };
    document.body.insertAdjacentHTML('beforeend', '<div id="design-recovery" class="design-backdrop hidden" data-design-dialog aria-labelledby="design-recovery-title"><form class="design-dialog" id="design-recovery-form"><button type="button" class="design-close" data-design-close aria-label="Close password recovery">×</button><h2 id="design-recovery-title">Reset your password</h2><label class="design-field">Email<input id="design-recovery-email" type="email" required autocomplete="email"></label><button type="button" id="design-recovery-send">Send reset email</button><p>Copy the reset link from your email without opening it, then paste it below.</p><label class="design-field">Password-reset link<input id="design-recovery-link" type="url" required autocomplete="off"></label><label class="design-field">New password<input id="design-recovery-password" type="password" minlength="8" required autocomplete="new-password"></label><p id="design-recovery-status" role="status"></p><button class="design-primary" type="submit">Save new password</button></form></div>');
    node('design-forgot-password').onclick=()=>{node('design-recovery-email').value=node('auth-email').value;openDialog('design-recovery');};
    node('design-recovery-send').onclick=async event=>{if(!node('design-recovery-email').reportValidity())return;event.target.disabled=true;try{const r=await api.auth.recovery({email:node('design-recovery-email').value});node('design-recovery-status').textContent=r.error||'If an account matches, a reset email is on its way.';}finally{event.target.disabled=false;}};
    node('design-recovery-form').onsubmit=async event=>{event.preventDefault();const button=event.submitter;button.disabled=true;try{const r=await api.auth.recovery({email:node('design-recovery-email').value,link:node('design-recovery-link').value,password:node('design-recovery-password').value});node('design-recovery-status').textContent=r.error||'Password updated. Close this panel and sign in.';if(!r.error){node('design-recovery-link').value='';node('design-recovery-password').value='';}}finally{button.disabled=false;}};
  }
  async function resumeManhwa() {
    const entry=MANHWA.library.find(i=>i.id===MANHWA.detailId);if(!entry)return;
    const saved=MANHWA.readerStateCache.get(entry.id)||{};
    const chapters=[...entry.chapters].sort(compareManhwaChaptersAsc);
    const last=chapters.find(c=>c.id===saved.currentChapterId);
    const chapter=(last&&!saved.chapters?.[last.id]?.completed?last:null)||chapters.find(c=>!saved.chapters?.[c.id]?.completed)||chapters[0];
    if(!chapter)return;
    remember('manhwa',entry);
    const button = node('design-manhwa-resume');
    button.disabled = true;
    try {
      if (!chapter.downloaded) {
        button.textContent = `Downloading chapter ${chapter.number}…`;
        const result = await api.manhwa.downloadChapter({seriesId:entry.id,chapterId:chapter.id});
        if (result.error) throw new Error(result.error);
        const fresh = await api.manhwa.getOne({seriesId:entry.id});
        if (fresh) { MANHWA.library[MANHWA.library.findIndex(i=>i.id===entry.id)] = fresh; renderManhwaLedger(fresh); }
      }
      if (MANHWA.detailId === entry.id && visible(node('manhwa-detail'))) await openManhwaReader(entry.id,chapter.id);
    } catch (error) { showToast(error.message, true); }
    finally { button.disabled = false; const fresh=MANHWA.library.find(i=>i.id===entry.id);if(fresh)renderManhwaLedger(fresh); }
  }
  function manhwaDetail(entry) {
    if(!state.ready)return;
    const saved=MANHWA.readerStateCache.get(entry.id)||{};const chapters=[...entry.chapters].sort(compareManhwaChaptersAsc);
    const chapter=chapters.find(c=>c.id===saved.currentChapterId&&!saved.chapters?.[c.id]?.completed)||chapters.find(c=>!saved.chapters?.[c.id]?.completed)||chapters[0];
    node('design-manhwa-resume').textContent=chapter?`${saved.currentChapterId?'Continue':'Start reading'} · Chapter ${chapter.number}`:'No chapters available';
    node('design-manhwa-resume').disabled=!chapter;
    const count=entry.chapters.filter(c=>c.downloaded).length;
    node('design-manhwa-availability').textContent=`${count} of ${entry.chapters.length} chapters downloaded`;
    const list=node('manhwa-detail-ledger');const rows=[...list.children];
    if(node('design-chapter-order').value==='oldest')rows.reverse().forEach(row=>list.append(row));
    rows.forEach(row=>{row.tabIndex=0;row.setAttribute('role','button');row.setAttribute('aria-label',row.innerText.replace(/\s+/g,' '));row.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();row.click();}};});
  }
  async function globalSearch() {
    openDialog('design-search');node('design-global-query').focus();
    if(!MANHWA.library.length){try{const [items,states]=await Promise.all([api.manhwa.getLibrary(),api.manhwa.getAllReaderStates()]);MANHWA.library=items||[];MANHWA.readerStateCache=new Map(Object.entries(states||{}));}catch{}}
    searchResults();
  }
  function searchResults(){
    const query=node('design-global-query').value.trim();const host=node('design-global-results');
    const entries=Object.keys(realmIds).flatMap(kind=>kindItems(kind).map(item=>({kind,item}))).filter(({item})=>!query||matchesSearchRecord([item.title,item.author,item.narrator,item.series],query)).slice(0,40);
    host.innerHTML=entries.length?entries.map(({kind,item},i)=>`<button data-result="${i}"><span>${labels[kind]}</span><strong>${h(item.title)}</strong><small>${h(item.author||item.narrator||'')} · ${h(detail(kind,item))}</small></button>`).join(''):'<p>No matching titles. Try another title or author.</p>';
    host.querySelectorAll('[data-result]').forEach(b=>b.onclick=()=>{const e=entries[Number(b.dataset.result)];openItem(e.kind,e.item);});
  }
  function syncStatus(statusOrObj){
    state.sync=typeof statusOrObj==='string'?statusOrObj:statusOrObj?.status||'idle';state.syncDetail=typeof statusOrObj==='object'?statusOrObj.detail||'':'';
    if(!state.ready)return;
    node('design-sync').textContent=({synced:'Library synced',syncing:'Syncing…',offline:'Offline · Changes queued',error:'Sync needs attention'})[state.sync]||'Device library';
    node('design-sync-summary').textContent=node('design-sync').textContent;
    node('design-sync-retry').textContent = state.sync === 'error' ? 'Retry sync' : 'Sync now';
    node('design-sync-detail').textContent=state.syncDetail||'Library sync and downloaded media are separate. Each title shows whether its files are saved on this device.';
  }
  function setup(){
    if(state.ready)return;
    state.views=read('views',{books:'covers',audiobooks:'list',manhwa:'covers'});
    document.body.classList.add('design-refined');
    document.body.insertAdjacentHTML('beforeend',`
      <nav id="design-nav" aria-label="Main navigation"><div>${['home',...Object.keys(realmIds)].map(k=>`<button data-nav="${k}">${k==='home'?'Home':labels[k]}</button>`).join('')}</div><div><button id="design-search-open" aria-label="Search all libraries">Search all <kbd>Ctrl+Shift+K</kbd></button><button id="design-refresh" aria-label="Refresh library">Refresh</button><button id="design-sync">Device library</button><button id="design-appearance">Nocturne</button><button id="design-preferences-open" aria-label="Preferences">Settings</button></div></nav>
      <aside id="design-mini-player" class="hidden" aria-label="Now playing"><button id="design-mini-open"><strong id="design-mini-title"></strong><span id="design-mini-chapter"></span></button><button id="design-mini-back" aria-label="Back 15 seconds">−15</button><button id="design-mini-play" aria-label="Play">▶</button><button id="design-mini-next" aria-label="Forward 30 seconds">+30</button><progress id="design-mini-progress" max="1" value="0" aria-label="Chapter progress"></progress></aside>
      <div id="design-search" class="design-backdrop hidden" data-design-dialog aria-labelledby="design-search-title"><section class="design-dialog"><button class="design-close" data-design-close aria-label="Close search">×</button><span class="design-eyebrow">Your entire collection</span><h2 id="design-search-title">Find your next page.</h2><label class="design-field">Search books, audio, and Manhwa<input type="search" id="design-global-query" placeholder="Title, author, or narrator" autocomplete="off"></label><div id="design-global-results"></div></section></div>
      <div id="design-detail" class="design-backdrop hidden" data-design-dialog aria-labelledby="design-detail-title"><section class="design-dialog"><button class="design-close" data-design-close aria-label="Close details">×</button><div id="design-detail-content"></div></section></div>
      <div id="design-preferences" class="design-backdrop hidden" data-design-dialog aria-labelledby="design-preferences-title"><section class="design-dialog"><button class="design-close" data-design-close aria-label="Close settings">×</button><span class="design-eyebrow">Make yourself at home</span><h2 id="design-preferences-title">Preferences</h2><label class="design-check"><input id="design-restore-library" type="checkbox">Open my last library at startup</label><label class="design-check"><input id="design-reduced-motion" type="checkbox">Reduce motion</label><p id="design-sync-summary"></p><p id="design-sync-detail"></p><button id="design-sync-retry" class="design-primary">Retry sync</button></section></div>`);
    node('sanctum-gateway').insertAdjacentHTML('beforeend','<section id="design-continue" class="hidden" aria-label="Continue your stories"></section>');
    const homeContent = document.createElement('div');
    homeContent.id = 'design-home-content';
    node('sanctum-gateway').append(homeContent);
    homeContent.append(document.querySelector('.gateway-title-lockup'), node('design-continue'), document.querySelector('.realm-display'));
    for(const kind of Object.keys(realmIds)){
      const prefix=realmIds[kind],realm=node(`${prefix}-realm`);
      realm.querySelector('header').insertAdjacentHTML('afterend',`<div class="design-toolbar" id="design-toolbar-${kind}"><label class="design-library-search"><span class="sr-only">Search your ${labels[kind]} library</span><input type="search" placeholder="Search your library" data-query autocomplete="off"></label><label><span class="sr-only">Filter</span><select data-filter><option value="all">All titles</option><option value="reading">In progress</option><option value="unread">Unread</option><option value="finished">Finished</option><option value="downloaded">Downloaded</option>${kind!=='manhwa'?'<option value="favorites">Favorites</option>':''}</select></label><label><span class="sr-only">Sort</span><select data-sort><option value="recent">Recent</option><option value="title">Title A–Z</option><option value="author">Creator A–Z</option></select></label>${kind!=='manhwa'?'<label><span class="sr-only">Collection</span><select data-collection><option value="">All collections</option></select></label><button data-manage>Collections</button>':''}<label><span class="sr-only">Library view</span><select data-view><option value="covers">Covers</option><option value="list">List</option><option value="${kind==='books'?'shelf':'gallery'}">${kind==='books'?'Shelf':'Gallery'}</option></select></label><span data-count aria-live="polite"></span></div><main id="design-library-${kind}" class="design-library"></main>`);
      const bar=node(`design-toolbar-${kind}`);
      const filterMenu = document.createElement('details');
      filterMenu.className = 'design-filter-menu';
      filterMenu.innerHTML = '<summary>Filters <span data-filter-indicator></span></summary><div class="design-filter-panel"></div>';
      const filterPanel = filterMenu.querySelector('div');
      for (const [selector, title] of [['[data-filter]', 'Status'], ['[data-collection]', 'Collection']]) {
        const control = bar.querySelector(selector);
        if (!control) continue;
        const label = control.closest('label');
        label.querySelector('span').classList.remove('sr-only');
        label.querySelector('span').textContent = title;
        filterPanel.append(label);
      }
      const manage = bar.querySelector('[data-manage]');
      if (manage) { manage.textContent = 'Manage collections'; filterPanel.append(manage); }
      bar.querySelector('.design-library-search').after(filterMenu);
      document.addEventListener('pointerdown', event => { if (!filterMenu.contains(event.target)) filterMenu.open = false; });
      filterMenu.addEventListener('keydown', event => { if (event.key === 'Escape') { filterMenu.open = false; filterMenu.querySelector('summary').focus(); } });

      bar.querySelector('[data-view]').value=state.views[kind]||'covers';
      bar.querySelector('[data-query]').oninput=e=>{state.query[kind]=e.target.value;refresh();};
      bar.querySelector('[data-filter]').onchange=e=>{state.filters[kind]=e.target.value;refresh();};
      bar.querySelector('[data-sort]').onchange=e=>{state.sorts[kind]=e.target.value;refresh();};
      bar.querySelector('[data-view]').onchange=e=>{state.views[kind]=e.target.value;write('views',state.views);refresh();};
      const select=bar.querySelector('[data-collection]');if(select)select.onchange=e=>{state.collections[kind]=e.target.value;refresh();};
      bar.querySelector('[data-manage]')?.addEventListener('click',()=>manageCollections(kind));
    }
    node('design-nav').querySelectorAll('[data-nav]').forEach(b=>b.onclick=()=>navigate(b.dataset.nav));
    node('design-appearance').onclick=()=>node('gateway-theme-toggle').click();
    node('design-search-open').onclick=globalSearch;node('design-global-query').oninput=searchResults;
    node('design-preferences-open').onclick=()=>openDialog('design-preferences');node('design-sync').onclick=()=>openDialog('design-preferences');
    node('design-restore-library').checked=read('restore-library',false);node('design-restore-library').onchange=e=>write('restore-library',e.target.checked);
    const reduced=read('reduced-motion',matchMedia('(prefers-reduced-motion: reduce)').matches);document.documentElement.classList.toggle('reduce-motion',reduced);node('design-reduced-motion').checked=reduced;node('design-reduced-motion').onchange=e=>{write('reduced-motion',e.target.checked);document.documentElement.classList.toggle('reduce-motion',e.target.checked);};
    node('design-sync-retry').onclick=async()=>{const b=node('design-sync-retry');b.disabled=true;try{const result=await api.sync.pull();if(result?.error)syncStatus({status:'error',detail:result.error});else{await loadLibrary();await enterManhwaRealm();syncStatus('synced');}}catch(e){syncStatus({status:'error',detail:e.message});}finally{b.disabled=false;}};
    node('design-sync-retry').textContent='Refresh library';
    node('design-refresh').onclick=async()=>{const button=node('design-refresh');button.disabled=true;button.textContent='Refreshing…';try{await refreshSharedLibrary();refresh();}finally{button.disabled=false;button.textContent='Refresh';}};
    node('design-mini-play').onclick=()=>togglePlay();node('design-mini-back').onclick=()=>skip(-15);node('design-mini-next').onclick=()=>skip(30);node('design-mini-open').onclick=()=>{if(S.currentBook)openEchoBook(S.currentBook.id);};
    const dismiss=document.createElement('button');dismiss.id='design-mini-dismiss';dismiss.textContent='×';dismiss.setAttribute('aria-label','Dismiss player');
    dismiss.onclick=()=>dismissAudioPlayer();node('design-mini-player').append(dismiss);
    let swipe=null,suppressClick=false;
    const mini=node('design-mini-player');
    mini.addEventListener('pointerdown',event=>{if(event.button!==0)return;swipe={x:event.clientX,y:event.clientY,id:event.pointerId,dragging:false};});
    mini.addEventListener('pointermove',event=>{
      if(!swipe||event.pointerId!==swipe.id)return;
      const dx=event.clientX-swipe.x,dy=event.clientY-swipe.y;
      if(!swipe.dragging&&Math.abs(dx)>12&&Math.abs(dx)>Math.abs(dy)*1.3){swipe.dragging=true;mini.setPointerCapture(event.pointerId);}
      if(swipe.dragging){event.preventDefault();mini.style.translate=dx+'px 0';mini.style.opacity=String(Math.max(.3,1-Math.abs(dx)/350));}
    });
    const finishSwipe=event=>{
      if(!swipe)return;const previous=swipe;swipe=null;mini.style.translate='';mini.style.opacity='';
      if(previous.dragging){suppressClick=true;setTimeout(()=>{suppressClick=false;},0);if(Math.abs(event.clientX-previous.x)>80)dismissAudioPlayer();}
    };
    mini.addEventListener('pointerup',finishSwipe);mini.addEventListener('pointercancel',()=>{swipe=null;mini.style.translate='';mini.style.opacity='';});
    mini.addEventListener('click',event=>{if(suppressClick){suppressClick=false;event.preventDefault();event.stopImmediatePropagation();}},true);
    for(const event of ['timeupdate','play','pause','loadedmetadata','ended'])audio.addEventListener(event,miniPlayer);
    document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&!e.shiftKey&&e.key.toLowerCase()==='k'&&!visible(node('reading-chamber'))&&!visible(node('echo-player'))&&!visible(node('manhwa-reader'))){const input=node(`design-toolbar-${state.active}`)?.querySelector('[data-query]');if(input){e.preventDefault();e.stopImmediatePropagation();input.focus();return;}}if((e.ctrlKey||e.metaKey)&&e.shiftKey&&e.key.toLowerCase()==='k'){e.preventDefault();e.stopImmediatePropagation();globalSearch();}},true);
    node('manhwa-detail-title').insertAdjacentHTML('afterend','<button id="design-manhwa-resume" class="design-primary">Start reading</button><p id="design-manhwa-availability"></p>');
    node('design-manhwa-resume').onclick=resumeManhwa;
    node('manhwa-detail-ledger').previousElementSibling.insertAdjacentHTML('beforebegin','<div class="design-chapter-toolbar"><label>Chapter order <select id="design-chapter-order"><option value="oldest">Oldest first</option><option value="newest">Newest first</option></select></label><button id="design-download-toggle" aria-expanded="false">Download chapters…</button></div>');
    node('design-chapter-order').onchange=()=>{const e=MANHWA.library.find(b=>b.id===MANHWA.detailId);if(e)renderManhwaLedger(e);};
    const bulk=node('manhwa-detail').querySelector('.ledger-bulk');bulk.id='design-download-options';bulk.classList.add('hidden');
    node('design-download-toggle').onclick=()=>{bulk.classList.toggle('hidden');node('design-download-toggle').setAttribute('aria-expanded',String(!bulk.classList.contains('hidden')));};
    node('manhwa-clear-read').textContent='Remove read downloads';node('manhwa-clear-all').textContent='Remove all downloads';
    for(const id of ['manhwa-clear-read','manhwa-clear-all'])node(id).title='Removes downloaded files from this device and cloud storage; keeps reading history.';
    node('manhwa-bulk-download-range').textContent='Download range';node('manhwa-bulk-download-all').textContent='Download all missing';
    node('manhwa-detail').querySelector('.ledger-head span').textContent='Chapters';
    document.body.insertAdjacentHTML('beforeend','<div id="design-new-collection" class="design-backdrop hidden" data-design-dialog aria-labelledby="design-collection-title"><form id="design-collection-form" class="design-dialog"><button type="button" class="design-close" data-design-close aria-label="Close collection form">×</button><h2 id="design-collection-title">New collection</h2><label class="design-field">Collection name<input id="design-collection-name" required maxlength="120" autocomplete="off"></label><p id="design-collection-error" role="alert"></p><button class="design-primary" type="submit">Create collection</button></form></div>');
    node('design-collection-form').onsubmit=async event=>{event.preventDefault();const button=event.submitter;button.disabled=true;try{const r=await api.collections.create({name:node('design-collection-name').value.trim(),mediaKind:state.collectionKind==='books'?'book':'audiobook'});if(r.error){node('design-collection-error').textContent=r.error;return;}upsertCollection(r.collection);state.collections[state.collectionKind]=r.collection.id;closeDialog('design-new-collection');await manageCollections(state.collectionKind);}finally{button.disabled=false;}};
    document.body.insertAdjacentHTML('beforeend', '<div id="design-artwork" class="design-backdrop hidden" data-design-dialog aria-labelledby="design-artwork-title"><section class="design-dialog design-artwork-panel"><button data-design-close class="design-close" aria-label="Close artwork editor">&#215;</button><span class="design-eyebrow">Your collection, your artwork</span><h2 id="design-artwork-title">Edit cover art</h2><p>Choose an image from your device, or restore the original artwork.</p><div class="design-artwork-layout"><div id="design-artwork-preview" class="design-artwork-preview"></div><div><label class="design-field">Artwork for<select id="design-artwork-slot"><option value="cover">Main cover</option><option value="list">List view</option><option value="shelf">Shelf view</option><option value="gallery">Gallery view</option></select></label><div class="design-artwork-actions"><button id="design-artwork-choose" class="design-primary">Choose image</button><button id="design-artwork-reset">Restore original</button></div><p id="design-artwork-status" role="status"></p></div></div></section></div>');
    node('design-artwork-choose').onclick = () => saveArtwork(false);
    node('design-artwork-reset').onclick = () => saveArtwork(true);
    node('design-artwork-slot').onchange = updateArtworkPreview;
    state.ready=true;setupAccount();setupDialogs();syncShell();syncStatus('idle');window.SanctumNavigation.setup(node('design-nav'));setupHomeBackground();setupHomeCopy();
  }
  function setupHomeCopy() {
    const overline=document.querySelector('.gateway-overline');
    const manifesto=document.querySelector('.gateway-manifesto');
    if (!overline || !manifesto) return;
    const phrases=[
      ['For the worlds that refuse to fade','Some worlds never let you go.','Keep them close.'],
      ['Beyond the last page','The story ends.','The obsession stays.'],
      ['A refuge from the ordinary','Leave the noise outside.','Enter another world.'],
      ['Built for unfinished nights','One more chapter.','Until the world goes quiet.'],
      ['Where legends outlive their endings','Not every escape is a retreat.','Some are a return.'],
      ['Keep what the world forgets','A thousand lives.','One place to return.']
    ];
    let index=0;
    const elements=[overline,manifesto];
    // Reserve the tallest entry at the current width so copy never moves the hero.
    const measure=()=>{
      elements.forEach(el=>el.style.minHeight='');
      const heights=[0,0];
      phrases.forEach(([title,first,second])=>{
        overline.textContent=title;
        manifesto.replaceChildren(document.createTextNode(first),document.createElement('br'),document.createTextNode(second));
        elements.forEach((el,i)=>heights[i]=Math.max(heights[i],el.getBoundingClientRect().height));
      });
      render();
      elements.forEach((el,i)=>el.style.minHeight=`${heights[i]}px`);
    };
    const render=()=>{
      const [title,first,second]=phrases[index];
      overline.textContent=title;
      manifesto.replaceChildren(document.createTextNode(first),document.createElement('br'),document.createTextNode(second));
    };
    measure();
    new ResizeObserver(measure).observe(overline.parentElement);
    setInterval(async()=>{
      if(document.hidden || !visible(node('sanctum-gateway'))) return;
      const reduced=document.documentElement.classList.contains('reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches;
      if(!reduced) await Promise.all(elements.map(el=>el.animate([{opacity:1},{opacity:0}],{duration:220,fill:'forwards'}).finished));
      index=(index+1)%phrases.length;
      render();
      elements.forEach(el=>el.getAnimations().forEach(animation=>animation.cancel()));
      if(!reduced) elements.forEach(el=>el.animate([{opacity:0,transform:'translateY(4px)'},{opacity:1,transform:'translateY(0)'}],{duration:420,easing:'ease-out'}));
    },6500);
  }
  function setupHomeBackground() {
    window.SanctumBackground.setup({ gateway: node('sanctum-gateway'), api, node, visible, openDialog, closeDialog });
  }
  function editArtwork(kind, item) {
    closeDialog('design-detail');
    state.artworkSelection = { kind, item };
    const select = node('design-artwork-slot');
    for (const option of select.options) option.disabled = option.value === 'shelf' ? kind !== 'books' : option.value === 'gallery' && kind === 'books';
    select.value = kind === 'books' && state.views[kind] === 'shelf' ? 'shelf' : 'cover';
    node('design-artwork-status').textContent = '';
    updateArtworkPreview();
    openDialog('design-artwork');
  }
  function updateArtworkPreview() {
    const selection = state.artworkSelection;
    if (!selection) return;
    const image = cover(selection.kind, selection.item, node('design-artwork-slot').value);
    node('design-artwork-preview').innerHTML = image ? '<img src="' + h(image) + '" alt="Artwork preview for ' + h(selection.item.title) + '">' : '<span>' + h(selection.item.title || 'No artwork') + '</span>';
  }
  async function saveArtwork(reset) {
    const { kind, item } = state.artworkSelection;
    const slot = node('design-artwork-slot').value;
    const buttons = [node('design-artwork-choose'), node('design-artwork-reset')];
    buttons.forEach(button => button.disabled = true);
    try {
      const result = await api.setCover({ bookId: item.id, slot, reset });
      if (!result) return;
      if (result.error) throw new Error(result.error);
      item.artwork = result.artwork;
      const current = kindItems(kind).find(value => value.id === item.id);
      if (current) current.artwork = result.artwork;
      if (S.currentBook?.id === item.id) S.currentBook.artwork = result.artwork;
      updateArtworkPreview();
      refresh(); updateNowPlayingDisplay(); updatePlayerBarInfo();
      node('design-artwork-status').textContent = result.sync?.queued ? 'Saved on this device. Cloud sync is pending.' : 'Image saved.';
    } catch (error) { node('design-artwork-status').textContent = error.message; }
    finally { buttons.forEach(button => button.disabled = false); }
  }
  async function manageCollections(kind){
    let id=state.collections[kind];
    if(!id){state.collectionKind=kind;node('design-collection-name').value='';node('design-collection-error').textContent='';openDialog('design-new-collection');return;}
    S.activeCollectionId=id;
    // The existing collection editor is shared by all library presentations.
    document.body.append(node('collection-manage-modal'));
    openCollectionManageModal();refresh();
  }
  async function loaded(){
    if(!state.ready)return;
    if(state.account!==prefKey()){state.account=prefKey();state.meta.clear();state.collections={};}hydrateBooks();renderContinue();
    if(!state.startup&&!visible(node('auth-form-wrap'))){state.startup=true;try{const [items,states]=await Promise.all([api.manhwa.getLibrary(),api.manhwa.getAllReaderStates()]);MANHWA.library=items||[];MANHWA.readerStateCache=new Map(Object.entries(states||{}));renderContinue();}catch{}
      const last=read('last-library','home');if(read('restore-library',false)&&realmIds[last])await navigate(last);
    }
  }
  return {editArtwork,setup,library,sorted,refresh,loaded,remember,syncStatus,manhwaDetail,progress,showDetails,openDialog,closeDialog,navigate,renderContinue,readerProgress(book,position){state.meta.set(String(book.id),position);remember('books',book);const footer=node('design-reading-progress');if(footer)footer.textContent=`${Math.round((position.percentage||0)*100)}% read`;}};
})();
