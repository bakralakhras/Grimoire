const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  SanctumSync,
  inferMediaKind,
  loadOrCreateDeviceId,
  normalizeProgressOperation,
  progressRowToLegacy,
} = require('../src/main/sanctum-sync');

async function main() {
  assert.equal(inferMediaKind({ epubPath: 'book.epub' }), 'book');
  assert.equal(inferMediaKind({ seriesId: 'series-1' }), 'manhwa');
  assert.equal(inferMediaKind({ seasonNumber: 2 }), 'show');
  assert.equal(inferMediaKind({ chapters: [{ filepath: 'chapter.mp3' }] }), 'audiobook');

  const normalized = normalizeProgressOperation({
    bookId: 'media-1',
    bookTitle: 'Empire of Silence',
    chapterIndex: 30,
    position: 59.402,
    speed: 1.25,
    fraction: 0.42,
    completed: false,
    metadata: { chapterIndex: 30, player: 'sanctum-desktop' },
    updatedAt: '2026-07-27T12:43:17.417Z',
  });
  assert.deepEqual({
    mediaId: normalized.mediaId,
    unitIndex: normalized.unitIndex,
    positionMs: normalized.positionMs,
    playbackRate: normalized.playbackRate,
    fraction: normalized.fraction,
    completed: normalized.completed,
  }, {
    mediaId: 'media-1',
    unitIndex: 30,
    positionMs: 59402,
    playbackRate: 1.25,
    fraction: 0.42,
    completed: false,
  });

  const legacy = progressRowToLegacy({
    media_id: 'media-1',
    unit_index: 30,
    position_ms: 59402,
    playback_rate: 1.25,
    fraction: 0.42,
    completed: false,
    metadata: { chapterIndex: 30, player: 'sanctum-desktop' },
    client_updated_at: '2026-07-27T12:43:17.417Z',
  });
  assert.equal(legacy.chapterIndex, 30);
  assert.equal(legacy.position, 59.402);
  assert.equal(legacy.fraction, 0.42);
  assert.equal(legacy.completed, false);
  assert.equal(legacy.metadata.player, 'sanctum-desktop');

  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-device-test-'));
  try {
    const file = path.join(temporary, 'device.json');
    const first = loadOrCreateDeviceId(file);
    const second = loadOrCreateDeviceId(file);
    assert.match(first, /^[0-9a-f-]{36}$/i);
    assert.equal(second, first);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }

  const rpcCalls = [];
  const sync = new SanctumSync({
    supabase: {
      from: () => { const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: { metadata: { desktopManifest: { contentRevision: 'revision-1' } } }, error: null }) }; return query; },
      rpc: async (name, payload) => {
        rpcCalls.push({ name, payload });
        return {
          data: {
            media_id: payload.p_media_id,
            unit_index: payload.p_unit_index,
            position_ms: payload.p_position_ms,
            playback_rate: payload.p_playback_rate,
            client_updated_at: payload.p_client_updated_at,
          },
          error: null,
        };
      },
    },
    getUser: () => ({ id: '00000000-0000-4000-8000-000000000001' }),
    getLocalMedia: () => ({ title: 'Empire of Silence' }),
    deviceId: '00000000-0000-4000-8000-000000000002',
  });
  sync.probe = async () => true;
  sync.ensureMediaAndLibrary = async () => {};
  const result = await sync.pushProgress({
    mediaId: 'media-1',
    mediaKind: 'audiobook',
    unitIndex: 30,
    positionMs: 59402,
    fraction: 0.42,
    completed: false,
    metadata: { chapterIndex: 30, player: 'sanctum-desktop' },
    updatedAt: '2026-07-27T12:43:17.417Z',
  });
  assert.equal(result.ok, true);
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].name, 'sanctum_upsert_progress');
  assert.equal(rpcCalls[0].payload.p_metadata.contentRevision, 'revision-1');
  assert.equal(rpcCalls[0].payload.p_position_ms, 59402);
  assert.equal(rpcCalls[0].payload.p_fraction, 0.42);
  assert.equal(rpcCalls[0].payload.p_completed, false);
  assert.equal(rpcCalls[0].payload.p_metadata.player, 'sanctum-desktop');

  await sync.pushArtwork({
    mediaId: 'media-1',
    mediaKind: 'audiobook',
    slot: 'cover',
    objectPath: 'user-1/media-1/artwork/cover/revision.jpg',
    storageProvider: 's3',
    bucketId: 's3:grimoire-library',
    updatedAt: '2026-09-20T12:00:00.000Z',
  });
  assert.equal(rpcCalls.length, 2);
  assert.equal(rpcCalls[1].name, 'sanctum_upsert_artwork_v3');
  assert.equal(rpcCalls[1].payload.p_storage_provider, 's3');
  assert.equal(rpcCalls[1].payload.p_bucket_id, 's3:grimoire-library');

  console.log('Cross-device sync contract smoke test passed.');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
