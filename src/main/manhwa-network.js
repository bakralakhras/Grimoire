'use strict';

const dns = require('dns').promises;
const net = require('net');
const { withDeadline } = require('./manhwa-search');
const checkedHosts = new Map();

function publicAddress(address) {
  if (net.isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || a === 169 && b === 254
      || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168 || a === 100 && b >= 64 && b <= 127
      || a === 198 && [18, 19].includes(b));
  }
  if (net.isIP(address) === 6) {
    const value = address.toLowerCase();
    // Public global unicast only; mapped, local, multicast and transition ranges are excluded.
    return /^[23][0-9a-f]{3}:/.test(value) && !value.startsWith('2001:db8:') && !value.startsWith('2002:');
  }
  return false;
}

async function validateUrl(value, { proxyOrigin, lookup = dns.lookup } = {}) {
  const url = new URL(value);
  if (url.username || url.password || url.hash) throw new Error('Invalid image address.');
  if (proxyOrigin && url.origin === proxyOrigin && url.hostname === '127.0.0.1') return url;
  if (url.protocol !== 'https:' || url.port && url.port !== '443') throw new Error('Sources must use HTTPS.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) {
    if (!publicAddress(host)) throw new Error('Local network addresses are not allowed.');
    return url;
  }
  if (!host.includes('.') || /(?:^|\.)(?:localhost|local|internal|home|lan|test|invalid)$/.test(host)) throw new Error('Local network addresses are not allowed.');
  if ((checkedHosts.get(host) || 0) < Date.now()) {
    const addresses = await withDeadline(() => lookup(host, { all: true }), 3000);
    if (!addresses.length || addresses.some(item => !publicAddress(item.address))) throw new Error('Source resolved to a private network address.');
    checkedHosts.set(host, Date.now() + 60000);
    while (checkedHosts.size > 200) checkedHosts.delete(checkedHosts.keys().next().value);
  }
  return url;
}

async function fetchResource(fetchImpl, value, { signal, timeoutMs = 12000, responseType = 'text', proxyOrigin, referer, maxBytes, lookup } = {}) {
  const limit = maxBytes || (responseType === 'buffer' ? 32 * 1024 * 1024 : 8 * 1024 * 1024);
  return withDeadline(async requestSignal => {
    let url = value;
    for (let hop = 0; hop < 5; hop++) {
      const validated = await validateUrl(url, { proxyOrigin, lookup });
      if (requestSignal.aborted) throw new DOMException('Cancelled.', 'AbortError');
      const response = await fetchImpl(validated.href, {
        signal: requestSignal, redirect: 'manual', credentials: 'omit',
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Sanctum/1.0', Accept: responseType === 'buffer' ? 'image/*' : 'application/json,text/html;q=0.9', ...(referer ? { Referer: referer } : {}) },
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        await response.body?.cancel();
        if (!location) throw new Error('Source returned an invalid redirect.');
        url = new URL(location, validated).href;
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        const error = new Error(`${validated.hostname} returned HTTP ${response.status}.`);
        error.status = response.status;
        error.retryAfterMs = Math.min(30000, Math.max(0, Number(response.headers.get('retry-after')) || 0) * 1000);
        throw error;
      }
      if (Number(response.headers.get('content-length')) > limit) { await response.body?.cancel(); throw new Error('Source response is too large.'); }
      const reader = response.body.getReader();
      const chunks = []; let size = 0;
      try {
        for (;;) {
          const { done, value: chunk } = await reader.read();
          if (done) break;
          size += chunk.byteLength;
          if (size > limit) throw new Error('Source response is too large.');
          chunks.push(Buffer.from(chunk));
        }
      } catch (error) { await reader.cancel().catch(() => {}); throw error; }
      const bytes = Buffer.concat(chunks, size);
      if (responseType === 'buffer') return bytes;
      const text = bytes.toString('utf8');
      return responseType === 'json' ? JSON.parse(text) : text;
    }
    throw new Error('Source redirected too many times.');
  }, timeoutMs, signal);
}

async function imageExtension(bytes) {
  const metadata = await require('sharp')(bytes, { limitInputPixels: 120000000 }).metadata();
  if (!['jpeg', 'png', 'webp', 'gif', 'avif', 'heif'].includes(metadata.format)
    || metadata.format === 'heif' && metadata.compression !== 'av1'
    || !metadata.width || !metadata.height || metadata.width * metadata.height > 120000000) throw new Error('The source returned an invalid page image.');
  return metadata.format === 'jpeg' ? 'jpg' : metadata.format === 'heif' ? 'avif' : metadata.format;
}

module.exports = { publicAddress, validateUrl, fetchResource, imageExtension };
