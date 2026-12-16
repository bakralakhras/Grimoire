'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');

async function uploadCloudFile({ client, getUser, filePath, objectPath, contentType, fetcher = fetch }) {
  const userId = getUser()?.id;
  if (!userId || !objectPath.startsWith(userId + '/')) throw Error('Connect the matching account to upload this file.');
  const stat = await fs.promises.stat(filePath);
  const checksum = await new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256'), stream = fs.createReadStream(filePath);
    stream.on('data', chunk => hash.update(chunk)); stream.on('error', reject); stream.on('end', () => resolve(hash.digest('base64')));
  });
  const { data, error } = await client.functions.invoke('s3-media-upload', { body: {
    objectPath, contentType: contentType || 'application/octet-stream', byteSize: stat.size, checksum,
  } });
  if (error || !data?.uploadUrl) {
    let detail = error?.message || data?.error || 'Cloud upload is unavailable.';
    try { detail = (await error?.context?.json())?.error || detail; } catch {}
    throw Error(detail);
  }
  const owner = () => { if (getUser()?.id !== userId) throw Error('Account changed during upload.'); };
  owner();
  const response = await fetcher(data.uploadUrl, { method: 'PUT', headers: { ...data.headers, 'Content-Length': String(stat.size) },
    body: fs.createReadStream(filePath), duplex: 'half' });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    const code = body.match(/<Code>([A-Za-z0-9]+)<\/Code>/)?.[1];
    throw Error(`Cloud upload failed (${response.status}${code ? '; ' + code : ''}). Refresh to retry.`);
  }
  owner();
  const verified = await fetcher(data.verifyUrl, { method: 'HEAD' });
  if (!verified.ok || Number(verified.headers.get('content-length')) !== stat.size) throw Error('Cloud upload verification failed.');
  owner();
  return { bucketId: data.bucketId, objectPath, byteSize: stat.size };
}
module.exports = { uploadCloudFile };
