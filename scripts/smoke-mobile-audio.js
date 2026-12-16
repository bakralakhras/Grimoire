const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');

const screen = read('mobile/src/app/index.tsx');
const provider = read('mobile/src/providers/audio-playback-provider.tsx');
const library = read('mobile/src/data/library.ts');
const progress = read('mobile/src/data/progress-sync.ts');
const appConfig = read('mobile/app.json');

assert.match(screen, /useLiveLibrary\(session\?\.user\.id\)/);
assert.match(screen, /continueListening\(books\)/);
assert.match(read('mobile/src/app/book/[id].tsx'), /<AudioReader/);
assert.match(screen, /resumeCard\(featured, 'Continue listening'\)/);
assert.match(screen, /open\(book, true\)/);
assert.match(screen, /RefreshControl/);
assert.doesNotMatch(screen, /covers\.openlibrary\.org|Add an audiobook|Choose audio files/);

assert.match(provider, /shouldPlayInBackground:\s*capabilities.backgroundPlayback/);
assert.match(provider, /interruptionMode:\s*'doNotMix'/);
assert.match(provider, /lockScreenControls\.activate\(/);
assert.match(read('mobile/src/lib/audio-capabilities.ts'), /setActiveForLockScreen\(true/);
assert.match(provider, /wholeSecond % 5 === 0/);
assert.match(provider, /status\.didJustFinish/);
assert.match(provider, /currentStatus\.didJustFinish[\s\S]*player\.seekTo\(0\)/);
assert.match(provider, /setPlaybackRate/);
assert.match(provider, /setSleepTimer/);
assert.match(provider, /persist\(trackIndexRef\.current, currentStatus\.currentTime\)/);

assert.match(read('mobile/src/data/asset-urls.ts'), /functions\.invoke\('s3-media-url'/);
assert.match(library, /refreshAudioTracks/);
assert.match(progress, /sanctum_upsert_progress/);
assert.match(progress, /metadata: update\.metadata/);
assert.match(appConfig, /FOREGROUND_SERVICE_MEDIA_PLAYBACK/);
assert.match(appConfig, /"expo-audio"/);

console.log('Mobile audiobook playback contract smoke test passed.');
