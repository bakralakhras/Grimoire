'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { ipcMain } = require('electron');

const MIN_ZOOM = .25;
const MAX_ZOOM = 5;

function installAppZoom(window, profile) {
  const contents = window.webContents;
  const file = path.join(profile, 'app-zoom.json');
  const clamp = value => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value));
  let factor = 1, saveTimer;
  try {
    const stored = JSON.parse(fs.readFileSync(file, 'utf8')).factor;
    if (Number.isFinite(stored) && stored > 0) factor = clamp(stored);
  } catch {}

  function save() {
    clearTimeout(saveTimer);
    try {
      fs.mkdirSync(profile, { recursive: true });
      fs.writeFileSync(file + '.tmp', JSON.stringify({ factor }), 'utf8');
      fs.renameSync(file + '.tmp', file);
    } catch (error) { console.warn('Could not save app zoom:', error.message); }
  }
  function set(value) {
    if (!Number.isFinite(value) || value <= 0 || contents.isDestroyed()) return;
    const next = clamp(value);
    if (Math.abs(next - factor) < .000001) return;
    contents.setZoomFactor(next);
    factor = contents.getZoomFactor();
    contents.send('app-zoom:changed', factor);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 150);
  }
  function change(_event, request = {}) {
    if (_event.sender !== contents) return;
    if (request.action === 'reset') set(1);
    else if (request.action === 'in') set(factor * 1.1);
    else if (request.action === 'out') set(factor / 1.1);
    else if (request.action === 'wheel' && Number.isFinite(request.deltaY)) {
      const multiplier = request.deltaMode === 1 ? 40 : request.deltaMode === 2 ? 800 : 1;
      const delta = Math.max(-240, Math.min(240, request.deltaY * multiplier));
      if (delta) set(factor * Math.exp(-delta * .0012));
    }
  }
  function keyboard(event, input) {
    if (input.type !== 'keyDown' || (!input.control && !input.meta) || input.alt) return;
    let action;
    if (['+', '=', 'Add'].includes(input.key) || input.code === 'NumpadAdd') action = 'in';
    else if (['-', '_', 'Subtract'].includes(input.key) || input.code === 'NumpadSubtract') action = 'out';
    else if (input.key === '0' || input.code === 'Numpad0') action = 'reset';
    if (!action) return;
    event.preventDefault();
    setImmediate(() => change({ sender: contents }, { action }));
  }
  ipcMain.on('app-zoom:change', change);
  ipcMain.handle('app-zoom:get', event => event.sender === contents ? factor : 1);
  contents.on('before-input-event', keyboard);
  contents.on('did-finish-load', () => {
    contents.setZoomFactor(factor);
    contents.send('app-zoom:changed', factor);
  });
  window.on('close', save);
  window.once('closed', () => {
    clearTimeout(saveTimer);
    ipcMain.removeListener('app-zoom:change', change);
    ipcMain.removeHandler('app-zoom:get');
  });
}

module.exports = { installAppZoom };
