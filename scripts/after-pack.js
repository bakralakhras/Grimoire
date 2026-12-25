const path = require('path');
const { spawnSync } = require('child_process');

module.exports = async function embedSanctumWindowsIcon(context) {
  if (context.electronPlatformName !== 'win32') return;

  const executable = path.join(context.appOutDir, 'Sanctum.exe');
  const icon = path.join(context.packager.projectDir, 'assets', 'sanctum-app-icon.ico');
  const version = context.packager.appInfo.version;
  const numericVersion = `${version.split('-')[0]}.0`;
  const rcedit = path.join(
    context.packager.projectDir,
    'node_modules',
    'electron-winstaller',
    'vendor',
    'rcedit.exe'
  );

  const result = spawnSync(rcedit, [
    executable,
    '--set-icon', icon,
    '--set-file-version', numericVersion,
    '--set-product-version', numericVersion,
    '--set-version-string', 'FileVersion', version,
    '--set-version-string', 'ProductVersion', version,
    '--set-version-string', 'ProductName', 'Sanctum',
    '--set-version-string', 'FileDescription', 'Sanctum',
    '--set-version-string', 'InternalName', 'Sanctum',
    '--set-version-string', 'OriginalFilename', 'Sanctum.exe'
  ], { encoding: 'utf8' });

  if (result.status !== 0) {
    throw new Error(`Failed to embed the Sanctum Windows icon: ${result.stderr || result.stdout}`);
  }
};
