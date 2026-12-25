'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');
const { build, Platform, Arch } = require('electron-builder');
const { UUID } = require('builder-util-runtime');

const project = path.resolve(__dirname, '..');
const pkg = require('../package.json');
const lock = require('../package-lock.json');
const [major, minor, patch] = pkg.version.split('.').map(Number);
const previousVersion = patch > 0 ? `${major}.${minor}.${patch - 1}` : '1.0.3';
const expectedGuid = UUID.v5('com.sanctum.archive', UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3'));
assert.equal(pkg.build.appId, 'com.sanctum.archive');
assert.equal(pkg.build.nsis.guid, expectedGuid, 'Keep the identity used by existing Sanctum installs');
assert.equal(pkg.version, lock.version);
assert.equal(pkg.version, lock.packages[''].version);
assert.equal(pkg.build.nsis.deleteAppDataOnUninstall, false);
assert.equal(pkg.build.nsis.oneClick, false);
assert.equal(pkg.build.nsis.allowToChangeInstallationDirectory, false);
assert(fs.existsSync(path.join(project, pkg.build.nsis.include)));

function run(executable, args) {
  return new Promise((resolve, reject) => {
    const process = spawn(executable, args, { windowsHide: true, stdio: 'ignore' });
    const timeout = setTimeout(() => {
      process.kill(); reject(new Error('Fixture installer did not finish within 60 seconds.'));
    }, 60000);
    process.once('error', error => { clearTimeout(timeout); reject(error); });
    process.once('exit', code => { clearTimeout(timeout); resolve(code); });
  });
}

function ps(script) {
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, encoding: 'utf8' }).trim();
}

(async () => {
  if (process.platform !== 'win32') {
    console.log('Installer identity, version and data-preservation checks passed; Windows integration requires Windows.');
    return;
  }
  // Use the production builder, NSIS template, options and welcome hook, with a
  // different app identity and process name. Never install over the real app.
  const suffix = crypto.randomBytes(6).toString('hex');
  const fixtureName = `sanctum-upgrade-fixture-${suffix}`;
  const fixtureGuid = crypto.randomUUID();
  assert.notEqual(fixtureGuid, expectedGuid);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), fixtureName + '-'));
  const installed = path.join(root, 'installed');
  const dataDir = path.join(process.env.APPDATA, fixtureName);
  const cacheDir = path.join(process.env.LOCALAPPDATA, fixtureName + '-updater');
  const uninstallKey = `HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${fixtureGuid}`;
  const registryKey = `HKCU:\\Software\\${fixtureGuid}`;
  const sentinel = Buffer.from('library, chapters, backgrounds and settings must survive');
  const sentinelPath = path.join(dataDir, 'preserved-library.txt');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(sentinelPath, sentinel);
  const assertData = () => assert.deepEqual(fs.readFileSync(sentinelPath), sentinel);
  const version = () => ps(`if (Test-Path -LiteralPath '${uninstallKey}') { (Get-ItemProperty -LiteralPath '${uninstallKey}').DisplayVersion }`);
  const assertOwned = (candidate, parent) => {
    const resolved = path.resolve(candidate), base = path.resolve(parent);
    assert(resolved.startsWith(base + path.sep), `Fixture path must remain within ${base}`);
    return resolved;
  };
  const report = { fixtureGuid, root, productVersion: pkg.version, stableProductGuid: expectedGuid };
  let uninstaller;
  try {
    async function installer(release) {
      const payload = path.join(root, 'payload-' + release);
      const output = path.join(root, 'build-' + release);
      fs.mkdirSync(path.join(payload, 'resources', 'app'), { recursive: true });
      // A small Windows PE as inert payload; runAfterFinish is disabled.
      fs.copyFileSync(path.join(process.env.SystemRoot, 'System32', 'where.exe'), path.join(payload, fixtureName + '.exe'));
      fs.writeFileSync(path.join(payload, 'resources', 'app', 'package.json'), JSON.stringify({ name: fixtureName, version: release }));
      if (release === previousVersion) fs.writeFileSync(path.join(payload, 'old-version-only.txt'), 'old application file');
      await build({
        projectDir: project, prepackaged: payload, publish: 'never',
        targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64),
        config: {
          ...pkg.build,
          appId: `com.sanctum.upgrade.fixture.${suffix}`, productName: fixtureName,
          afterPack: null, publish: null,
          directories: { output },
          extraMetadata: { name: fixtureName, version: release },
          nsis: { ...pkg.build.nsis, guid: fixtureGuid, runAfterFinish: false, createDesktopShortcut: false, createStartMenuShortcut: false, uninstallDisplayName: fixtureName },
        },
      });
      return path.join(output, `Sanctum-Setup-${release}-x64.exe`);
    }
    const oldSetup = await installer(previousVersion);
    const newSetup = await installer(pkg.version);
    assert.equal(version(), '', 'The fixture starts with no registered installation');
    assert.equal(await run(oldSetup, ['/S', '/currentuser', `/D=${installed}`]), 0);
    uninstaller = path.join(installed, `Uninstall ${fixtureName}.exe`);
    assert.equal(version(), previousVersion);
    assert(fs.existsSync(path.join(installed, 'old-version-only.txt')));
    assertData();
    // No /D: discovery must reuse the registered installation automatically.
    assert.equal(await run(newSetup, ['/S', '/currentuser']), 0);
    assert.equal(version(), pkg.version);
    assert.equal(JSON.parse(fs.readFileSync(path.join(installed, 'resources', 'app', 'package.json'))).version, pkg.version);
    assert(!fs.existsSync(path.join(installed, 'old-version-only.txt')), 'Old application files are removed');
    assertData(); report.upgradeAndOldFileRemoval = 'passed';
    assert.equal(await run(newSetup, ['/S', '/currentuser']), 0);
    assert.equal(version(), pkg.version); assertData(); report.sameVersionReinstall = 'passed';
    assert.equal(await run(oldSetup, ['/S', '/currentuser']), 1638);
    assert.equal(version(), pkg.version); assertData(); report.downgradeBlocked = 'passed';
    assert.equal(await run(uninstaller, ['/S', '/currentuser', `_?=${installed}`]), 0);
    assert.equal(version(), ''); assertData(); report.uninstallKeepsData = 'passed';
    report.realInstallationUntouched = true;
    const reportPath = path.join(project, 'dist', 'windows-installer-validation.json');
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    console.log(`Windows installer: stable identity, detected ${previousVersion} and upgraded to ${pkg.version} in place, removed obsolete files, retained library data, reinstalled same version, blocked downgrade, and preserved data on uninstall. All exercised under an isolated fixture identity.`);
  } finally {
    if (version() && uninstaller && fs.existsSync(uninstaller)) await run(uninstaller, ['/S', '/currentuser', `_?=${installed}`]);
    // Remove only the two unique fixture registry keys and owned directories.
    assert(fixtureGuid !== expectedGuid);
    ps(`foreach ($fixtureKey in @('${uninstallKey}','${registryKey}')) { if (Test-Path -LiteralPath $fixtureKey) { Remove-Item -LiteralPath $fixtureKey -Recurse -Force -ErrorAction Stop } }`);
    for (const [directory, parent] of [[dataDir, process.env.APPDATA], [cacheDir, process.env.LOCALAPPDATA], [root, os.tmpdir()]]) {
      const safe = assertOwned(directory, parent);
      if (fs.existsSync(safe)) ps(`Remove-Item -LiteralPath '${safe.replace(/'/g, "''")}' -Recurse -Force`);
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
