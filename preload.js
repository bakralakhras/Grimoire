const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // Window
  minimize: () => ipcRenderer.send('window:minimize'),
  maximize: () => ipcRenderer.send('window:maximize'),
  expand:   () => ipcRenderer.send('window:expand'),
  close:    () => ipcRenderer.send('window:close'),
  zoom: {
    change: action => ipcRenderer.send('app-zoom:change', { action }),
    wheel: (deltaY, deltaMode = 0) => ipcRenderer.send('app-zoom:change', { action: 'wheel', deltaY, deltaMode }),
    reset: () => ipcRenderer.send('app-zoom:change', { action: 'reset' }),
    get: () => ipcRenderer.invoke('app-zoom:get'),
    onChange: callback => {
      const listener = (_event, factor) => callback(factor);
      ipcRenderer.on('app-zoom:changed', listener);
      return () => ipcRenderer.removeListener('app-zoom:changed', listener);
    },
  },
  homeBackground: {
    choose: data => ipcRenderer.invoke('homeBackground:choose', data),
    sync: data => ipcRenderer.invoke('homeBackground:sync', data),
    get: () => ipcRenderer.invoke('homeBackground:get'),
    set: data => ipcRenderer.invoke('homeBackground:set', data),
    appearance: data => ipcRenderer.invoke('homeBackground:appearance', data),
    layout: data => ipcRenderer.invoke('homeBackground:layout', data),
  },

  // Library
  openFolder:      ()    => ipcRenderer.invoke('dialog:openFolder'),
  openEpubFile:    ()    => ipcRenderer.invoke('dialog:openEpubFile'),
  openEpubFiles:   ()    => ipcRenderer.invoke('dialog:openEpubFiles'),
  previewEpub:     path  => ipcRenderer.invoke('library:previewEpub', path),
  openImageFile:   ()    => ipcRenderer.invoke('dialog:openImageFile'),
  importFolder: (p)      => ipcRenderer.invoke('library:import', p),
  importEpub:   (data)   => ipcRenderer.invoke('library:importEpub', data),
  onEpubImportProgress: (callback) => {
    ipcRenderer.removeAllListeners('archive:importProgress');
    ipcRenderer.on('archive:importProgress', (_event, data) => callback(data));
  },
  novelSearch: {
    status:   ()       => ipcRenderer.invoke('novels:status'),
    setup:    ()       => ipcRenderer.invoke('novels:setup'),
    search:   (data)   => ipcRenderer.invoke('novels:search', data),
    download: (data)   => ipcRenderer.invoke('novels:download', data),
    jobs:     ()       => ipcRenderer.invoke('novels:jobs'),
    resume:   (jobId)  => ipcRenderer.invoke('novels:resume', { jobId }),
    remove:   (jobId)  => ipcRenderer.invoke('novels:remove', { jobId }),
    markImported: (jobId) => ipcRenderer.invoke('novels:markImported', { jobId }),
    markImportPending: (jobId, error) =>
      ipcRenderer.invoke('novels:markImportPending', { jobId, error }),
    cancel:   (jobId)  => ipcRenderer.invoke('novels:cancel', { jobId }),
    onProgress: (callback) => {
      const listener = (_event, data) => callback(data);
      ipcRenderer.on('novels:progress', listener);
      return () => ipcRenderer.removeListener('novels:progress', listener);
    },
  },
  book: {
    transcribe: (bookId) => ipcRenderer.invoke('book:transcribe', bookId),
  },
  getLibrary:   ()       => ipcRenderer.invoke('library:getAll'),
  getBook:      (id)     => ipcRenderer.invoke('library:getBook', id),
  deleteBook:   (id)     => ipcRenderer.invoke('library:delete', id),
  renameBook:   (data)   => ipcRenderer.invoke('library:rename', data),
  updateBookMetadata: (data) => ipcRenderer.invoke('library:updateMetadata', data),
  collections: {
    getAll:      ()       => ipcRenderer.invoke('collections:getAll'),
    create:      (data)   => ipcRenderer.invoke('collections:create', data),
    rename:      (data)   => ipcRenderer.invoke('collections:rename', data),
    delete:      (data)   => ipcRenderer.invoke('collections:delete', data),
    updateBooks: (data)   => ipcRenderer.invoke('collections:updateBooks', data),
    setCover:    (data)   => ipcRenderer.invoke('collections:setCover', data),
    removeCover: (data)   => ipcRenderer.invoke('collections:removeCover', data),
  },
  setCover:      (bookId) => ipcRenderer.invoke('book:setCover', bookId),
  setBackground: (bookId) => ipcRenderer.invoke('book:setBackground', bookId),

  // Movies & shows
  screen: {
    getStatus: ()          => ipcRenderer.invoke('screen:getStatus'),
    setApiKey: (data)      => ipcRenderer.invoke('screen:setApiKey', data),
    search: (data)         => ipcRenderer.invoke('screen:search', data),
    getLibrary: ()         => ipcRenderer.invoke('screen:getLibrary'),
    add: (data)            => ipcRenderer.invoke('screen:add', data),
    remove: (data)         => ipcRenderer.invoke('screen:remove', data),
    attachVideos: (data)   => ipcRenderer.invoke('screen:attachVideos', data),
    getPlaybackSource: (data) => ipcRenderer.invoke('screen:getPlaybackSource', data),
    saveProgress: (data)   => ipcRenderer.invoke('screen:saveProgress', data),
  },

  // Playback
  savePlayback: (data)   => ipcRenderer.invoke('playback:save', data),
  getPlayback:  (bookId) => ipcRenderer.invoke('playback:get', bookId),
  resetPlayback: (bookId) => ipcRenderer.invoke('playback:reset', bookId),

  // Bookmarks
  addBookmark:    (data) => ipcRenderer.invoke('bookmarks:add', data),
  getBookmarks:   (id)   => ipcRenderer.invoke('bookmarks:get', id),
  deleteBookmark: (data) => ipcRenderer.invoke('bookmarks:delete', data),
  renameBookmark: (data) => ipcRenderer.invoke('bookmarks:rename', data),

  // Rating
  setRating: (data) => ipcRenderer.invoke('book:setRating', data),
  setFavorite: (data) => ipcRenderer.invoke('book:setFavorite', data),

  // Chapters
  updateChapterDuration: (data) => ipcRenderer.invoke('chapters:updateDuration', data),

  // Transcription
  transcribe: (bookId) => ipcRenderer.invoke('book:transcribe:legacy', bookId),
  retranscribe: (bookId) => ipcRenderer.invoke('book:transcribe:legacy', bookId),
  getTranscribeJob: (bookId) => ipcRenderer.invoke('transcribe:getJob', bookId),
  cancelTranscribe: (bookId) => ipcRenderer.invoke('transcribe:cancel', bookId),
  onTranscribeProgress: (cb) => {
    const listener = (_e, data) => cb(data);
    ipcRenderer.on('transcribe:progress', listener);
    return () => ipcRenderer.removeListener('transcribe:progress', listener);
  },
  transcriptExists: (bookId) => ipcRenderer.invoke('transcript:exists', bookId),
  getTranscript:      (bookId) => ipcRenderer.invoke('transcript:get', bookId),
  getTranscriptWords: (bookId) => ipcRenderer.invoke('transcript:getWords', bookId),

  // Chapter splitting
  detectSilences: (bookId, opts) => ipcRenderer.invoke('book:detectSilences', { bookId, ...opts }),
  splitAtPoints:  (bookId, splitPoints) => ipcRenderer.invoke('book:splitAtPoints', { bookId, splitPoints }),
  splitReplaceCatalogChapters: (bookId, splitPoints) => ipcRenderer.invoke('catalog:splitReplaceChapters', { bookId, splitPoints }),
  onSplitProgress: (cb) => {
    ipcRenderer.removeAllListeners('split:progress');
    ipcRenderer.on('split:progress', (_e, data) => cb(data));
  },

  // AI chapter detection (sliding window scan)
  detectChaptersAI: (bookId, stepSeconds)    => ipcRenderer.invoke('book:detectChaptersAI', { bookId, stepSeconds }),
  // Known chapter count detection
  detectByCount:    (bookId, chapterCount)   => ipcRenderer.invoke('book:detectByCount', { bookId, chapterCount }),
  onAIProgress: (cb) => {
    ipcRenderer.removeAllListeners('ai:progress');
    ipcRenderer.on('ai:progress', (_e, data) => cb(data));
  },

  // S3 cloud storage (config only — uploads go through catalog:upload)
  s3: {
    getConfig:       ()     => ipcRenderer.invoke('s3:getConfig'),
    saveConfig:      (cfg)  => ipcRenderer.invoke('s3:saveConfig', cfg),
    testConfig:      ()     => ipcRenderer.invoke('s3:testConfig'),
    getPresignedUrl: (data) => ipcRenderer.invoke('s3:getPresignedUrl', data),
  },

  // Catalog marketplace
  catalog: {
    getAll:            ()      => ipcRenderer.invoke('catalog:getAll'),
    getUserLibrary:    ()      => ipcRenderer.invoke('catalog:getUserLibrary'),
    addToLibrary:      (data)  => ipcRenderer.invoke('catalog:addToLibrary', data),
    removeFromLibrary: (data)  => ipcRenderer.invoke('catalog:removeFromLibrary', data),
    getPresignedUrl:   (data)  => ipcRenderer.invoke('catalog:getPresignedUrl', data),
    upload:            (data)  => ipcRenderer.invoke('catalog:upload', data),
    editBook:          (data)  => ipcRenderer.invoke('catalog:editBook', data),
    deleteBook:        (data)  => ipcRenderer.invoke('catalog:deleteBook', data),
    splitReplaceChapters: (data) => ipcRenderer.invoke('catalog:splitReplaceChapters', data),
    onUploadProgress:  (cb) => {
      ipcRenderer.removeAllListeners('catalog:uploadProgress');
      ipcRenderer.on('catalog:uploadProgress', (_e, data) => cb(data));
    },
    cancelDownload:    (data) => ipcRenderer.invoke('catalog:cancelDownload', data),
    download:          (data) => ipcRenderer.invoke('catalog:download', data),
    removeLocalFiles:  (data) => ipcRenderer.invoke('catalog:removeLocalFiles', data),
    redownload:        (data) => ipcRenderer.invoke('catalog:redownload', data),
    getDownloadState:  (data) => ipcRenderer.invoke('catalog:getDownloadState', data),
    onDownloadProgress: (cb) => {
      ipcRenderer.removeAllListeners('catalog:downloadProgress');
      ipcRenderer.on('catalog:downloadProgress', (_e, data) => cb(data));
    },
  },

  // EPUB reader
  epub: {
    openFilePicker:    ()      => ipcRenderer.invoke('dialog:openEpubFile'),
    attachLocal:       (data)  => ipcRenderer.invoke('epub:attachLocal', data),
    attachCatalog:     (data)  => ipcRenderer.invoke('epub:attachCatalog', data),
    ensureAndParse:    (data)  => ipcRenderer.invoke('epub:ensureAndParse', data),
    getPublication:    (data)  => ipcRenderer.invoke('epub:getPublication', data),
    getReadingPos:     (data)  => ipcRenderer.invoke('epub:getReadingPos', data),
    saveReadingPos:    (data)  => ipcRenderer.invoke('epub:saveReadingPos', data),
    getSummary:        (data)  => ipcRenderer.invoke('epub:getSummary', data),
    getReaderSettings: ()      => ipcRenderer.invoke('epub:getReaderSettings'),
    saveReaderSettings:(data)  => ipcRenderer.invoke('epub:saveReaderSettings', data),
    getReaderState:    (data)  => ipcRenderer.invoke('epub:getReaderState', data),
    saveReaderState:   (data)  => ipcRenderer.invoke('epub:saveReaderState', data),
    onUploadProgress:  (cb) => {
      ipcRenderer.removeAllListeners('epub:uploadProgress');
      ipcRenderer.on('epub:uploadProgress', (_e, data) => cb(data));
    },
  },

  // Auto-update
  update: {
    getVersion:   ()   => ipcRenderer.invoke('update:getVersion'),
    download:     ()   => ipcRenderer.invoke('update:download'),
    install:      ()   => ipcRenderer.invoke('update:install'),
    onAvailable:  (cb) => ipcRenderer.on('update:available',  (_e, d) => cb(d)),
    onProgress:   (cb) => ipcRenderer.on('update:progress',   (_e, d) => cb(d)),
    onDownloaded: (cb) => ipcRenderer.on('update:downloaded', (_e, d) => cb(d)),
  },

  // Auth
  auth: {
    getSession:     ()     => ipcRenderer.invoke('auth:getSession'),
    login:          (data) => ipcRenderer.invoke('auth:login', data),
    signup:         (data) => ipcRenderer.invoke('auth:signup', data),
    recovery:       (data) => ipcRenderer.invoke('auth:recovery', data),
    logout:         ()     => ipcRenderer.invoke('auth:logout'),
  },

  comments: {
    getBook:       (data) => ipcRenderer.invoke('comments:getBook', data),
    create:        (data) => ipcRenderer.invoke('comments:create', data),
    delete:        (data) => ipcRenderer.invoke('comments:delete', data),
    notifyReached: (data) => ipcRenderer.send('comment:reached', data),
    onSeekRequest: (cb) => {
      ipcRenderer.removeAllListeners('comment:seekTo');
      ipcRenderer.on('comment:seekTo', (_e, data) => cb(data));
    },
  },

  // Manhwa (The Cabinet)
  manhwa: {
    search:            (data) => ipcRenderer.invoke('manhwa:search', data),
    cancelSearch:      (data) => ipcRenderer.invoke('manhwa:cancelSearch', data),
    onSearchUpdate: (cb) => {
      const listener = (_e, data) => cb(data);
      ipcRenderer.on('manhwa:searchUpdate', listener);
      return () => ipcRenderer.removeListener('manhwa:searchUpdate', listener);
    },
    getSeries:         (data) => ipcRenderer.invoke('manhwa:getSeries', data),
    add:               (data) => ipcRenderer.invoke('manhwa:add', data),
    getLibrary:        ()     => ipcRenderer.invoke('manhwa:getLibrary'),
    getOne:            (data) => ipcRenderer.invoke('manhwa:getOne', data),
    setScanlator:      (data) => ipcRenderer.invoke('manhwa:setScanlator', data),
    markSeen:          (data) => ipcRenderer.invoke('manhwa:markSeen', data),
    listDownloadJobs:  ()     => ipcRenderer.invoke('manhwa:listDownloadJobs'),
    queueDownloads:    (data) => ipcRenderer.invoke('manhwa:queueDownloads', data),
    cancelDownloadJob: (data) => ipcRenderer.invoke('manhwa:cancelDownloadJob', data),
    resumeDownloadJob: (data) => ipcRenderer.invoke('manhwa:resumeDownloadJob', data),
    removeDownloadJob: (data) => ipcRenderer.invoke('manhwa:removeDownloadJob', data),
    downloadChapter:   (data) => ipcRenderer.invoke('manhwa:downloadChapter', data),
    downloadChapters:  (data) => ipcRenderer.invoke('manhwa:downloadChapters', data),
    cancelDownload:    (data) => ipcRenderer.invoke('manhwa:cancelDownload', data),
    checkUpdates:      (data) => ipcRenderer.invoke('manhwa:checkUpdates', data),
    checkAllUpdates:   ()     => ipcRenderer.invoke('manhwa:checkAllUpdates'),
    removeChapter:     (data) => ipcRenderer.invoke('manhwa:removeChapter', data),
    removeDownloadedChapters: (data) => ipcRenderer.invoke('manhwa:removeDownloadedChapters', data),
    delete:            (data) => ipcRenderer.invoke('manhwa:delete', data),
    openChapter:       (data) => ipcRenderer.invoke('manhwa:openChapter', data),
    getReaderState:    (data) => ipcRenderer.invoke('manhwa:getReaderState', data),
    getAllReaderStates:()     => ipcRenderer.invoke('manhwa:getAllReaderStates'),
    saveReaderState:   (data) => ipcRenderer.invoke('manhwa:saveReaderState', data),
    getReaderSettings: ()     => ipcRenderer.invoke('manhwa:getReaderSettings'),
    saveReaderSettings:(data) => ipcRenderer.invoke('manhwa:saveReaderSettings', data),
    onProgress: (cb) => {
      const listener = (_e, data) => cb(data);
      ipcRenderer.on('manhwa:progress', listener);
      return () => ipcRenderer.removeListener('manhwa:progress', listener);
    },
  },

  sourceHub: {
    status:          ()     => ipcRenderer.invoke('sourceHub:status'),
    setup:           ()     => ipcRenderer.invoke('sourceHub:setup'),
    listExtensions:  (data) => ipcRenderer.invoke('sourceHub:listExtensions', data),
    updateExtension: (data) => ipcRenderer.invoke('sourceHub:updateExtension', data),
    listSources:     (data) => ipcRenderer.invoke('sourceHub:listSources', data),
    onProgress: (cb) => {
      const listener = (_event, data) => cb(data);
      ipcRenderer.on('sourceHub:progress', listener);
      return () => ipcRenderer.removeListener('sourceHub:progress', listener);
    },
  },

  // Sync
  sync: {
    push:      (op) => ipcRenderer.invoke('sync:push', op),
    pull:      ()   => ipcRenderer.invoke('sync:pull'),
    pullProgress: () => ipcRenderer.invoke('sync:pullProgress'),
    onProgress: (cb) => {
      const listener = (_event, progress) => cb(progress);
      ipcRenderer.on('sync:progress', listener);
      return () => ipcRenderer.removeListener('sync:progress', listener);
    },
    getStatus: ()   => ipcRenderer.invoke('sync:getStatus'),
    getCapabilities: () => ipcRenderer.invoke('sync:getCapabilities'),
    onStatus:  (cb) => {
      ipcRenderer.removeAllListeners('sync:status');
      ipcRenderer.on('sync:status', (_e, status) => cb(status));
    },
  },
});
