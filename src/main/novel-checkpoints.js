const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DOMParser } = require('@xmldom/xmldom');
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
async function atomicWrite(file, value) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await fs.promises.writeFile(file + '.part', value);
  await fs.promises.rename(file + '.part', file);
}
async function readJson(file) { try { return JSON.parse(await fs.promises.readFile(file, 'utf8')); } catch { return null; } }
function validChapter(text) {
  if (!text || !/<\/html>\s*$/.test(text) || !/<p[ >]/.test(text)) return false;
  let invalid = false;
  const doc = new DOMParser({ errorHandler: { warning: () => { invalid = true; }, error: () => { invalid = true; }, fatalError: () => { invalid = true; } } }).parseFromString(text, 'application/xhtml+xml');
  return !invalid && doc.documentElement?.localName === 'html' && doc.getElementsByTagName('body').length === 1;
}
async function savedChapter(file, identity, { allowLegacy = false } = {}) {
  let text;
  try { text = await fs.promises.readFile(file, 'utf8'); } catch { return false; }
  if (!validChapter(text)) return false;
  const saved = await readJson(file + '.json');
  if (saved) return saved.identity === identity && saved.sha256 === digest(text);
  if (!allowLegacy) return false;
  // Old Chikari checkpoints were positional: verify the embedded chapter number
  // before adopting one, rather than trusting a filename or a file's size.
  const number = text.match(/<(?:title|h1)>Chapter\s+(\d+(?:\.\d+)?)(?=\s|:|<|-)/i)?.[1];
  if (number == null || Number(number) !== Number(identity.split('#').pop())) return false;
  await atomicWrite(file + '.json', JSON.stringify({ identity, sha256: digest(text) }));
  return true;
}
async function saveChapter(file, text, identity) {
  if (!validChapter(text)) { const error = new Error('The source returned an invalid chapter document.'); error.status = 502; throw error; }
  await atomicWrite(file, text);
  await atomicWrite(file + '.json', JSON.stringify({ identity, sha256: digest(text) }));
}
async function cachedResource(directory, key, get, validate = () => true) {
  const file = path.join(directory, 'source-cache', digest(key) + '.json');
  const cached = await readJson(file);
  if (cached?.key === key && validate(cached.value)) return cached.value;
  const value = await get();
  if (!validate(value)) { const error = new Error('The source returned an incomplete or invalid catalogue.'); error.status = 502; throw error; }
  await atomicWrite(file, JSON.stringify({ key, value }));
  return value;
}
module.exports = { atomicWrite, readJson, validChapter, savedChapter, saveChapter, cachedResource };
