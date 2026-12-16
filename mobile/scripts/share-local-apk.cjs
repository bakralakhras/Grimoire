'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const version = require('../package.json').version;
const filename = `Sanctum-Android-${version}.apk`;
const apk = path.join(root, 'dist', filename);
if (!fs.existsSync(apk)) throw new Error('Build the APK with npm run apk:local first.');
const privateAddress = value => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(value);
const host = process.env.SANCTUM_APK_HOST || Object.values(os.networkInterfaces()).flat()
  .find(address => address.family === 'IPv4' && !address.internal && privateAddress(address.address))?.address;
if (!host || !privateAddress(host)) throw new Error('Connect to Wi-Fi and set SANCTUM_APK_HOST to this computer\'s local IPv4 address.');
const port = 8787;
const route = '/' + crypto.randomBytes(8).toString('hex') + '/' + filename;
const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
const rule = `Sanctum-Apk-Transfer-${process.pid}`;
const quote = value => "'" + value.replaceAll("'", "''") + "'";
function powershell(command) {
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, stdio: 'pipe' });
}
const server = http.createServer((request, response) => {
  if (request.url !== route || !['GET', 'HEAD'].includes(request.method)) { response.writeHead(404); response.end(); return; }
  const size = fs.statSync(apk).size;
  let start = 0, end = size - 1, status = 200;
  const range = request.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
  if (range) { start = Number(range[1]); end = range[2] ? Math.min(end, Number(range[2])) : end; status = 206; }
  if (start > end || start >= size) { response.writeHead(416, { 'Content-Range': `bytes */${size}` }); response.end(); return; }
  response.writeHead(status, { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Disposition': `attachment; filename="${filename}"`,
    'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store',
    ...(status === 206 ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}) });
  if (request.method === 'HEAD') { response.end(); return; }
  const stream = fs.createReadStream(apk, { start, end });
  stream.on('error', () => response.destroy()); response.on('close', () => stream.destroy()); stream.pipe(response);
});
server.once('error', error => { console.error(error.message); process.exit(1); });
server.listen(port, host, () => {
  try {
    powershell(`New-NetFirewallRule -Name ${quote(rule)} -DisplayName 'Sanctum APK transfer (temporary)' -Direction Inbound -Action Allow -Protocol TCP -LocalPort ${port} -LocalAddress ${quote(host)} -RemoteAddress LocalSubnet -Program ${quote(process.execPath)} -Profile Any | Out-Null`);
    const info = { url: `http://${host}:${port}${route}`, expiresAt, pid: process.pid, apk, firewallRule: rule };
    fs.writeFileSync(path.join(root, '.expo', 'local-apk', 'share.json'), JSON.stringify(info, null, 2));
    console.log(JSON.stringify(info));
  } catch { console.error('Could not open the temporary local-network firewall rule.'); server.close(); process.exitCode = 1; }
});
let cleaned = false;
function cleanup() { if (cleaned) return; cleaned = true; try { powershell(`Remove-NetFirewallRule -Name ${quote(rule)} -ErrorAction SilentlyContinue`); } catch {} }
const timer = setTimeout(() => { cleanup(); server.close(() => process.exit()); setTimeout(() => process.exit(), 1000).unref(); }, 60 * 60 * 1000);
server.on('close', () => { clearTimeout(timer); cleanup(); });
process.on('exit', cleanup);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { cleanup(); process.exit(); });
