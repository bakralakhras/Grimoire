# Windows releases

Run the newest `Sanctum-Setup-<version>-x64.exe`. Setup detects the existing registered Sanctum installation, displays the installed and new versions, closes the running app through the standard installer prompt, and replaces the application in its existing folder. There is no need to uninstall first. It preserves the library, downloaded chapters, custom backgrounds, and settings. Windows Apps lists one Sanctum installation with the new version.

Running the same version again reinstalls its application files. An older installer is blocked when a newer version is installed. A fresh installation uses the normal setup wizard. Existing per-user and per-machine installation detection remains handled by electron-builder's assisted NSIS installer.

The application identity must remain stable across releases:

- `build.appId`: `com.sanctum.archive`
- `build.nsis.guid`: `1e1f5071-1442-5f83-8faa-3c0c12368769`
- package name: `sanctum`
- product and shortcut name: `Sanctum`
- `deleteAppDataOnUninstall`: `false`

The pinned GUID is the identity derived by the existing 1.0.3 installer and found in its Windows uninstall registry entry. Do not generate a new GUID for each release. NSIS performs the previous uninstaller transaction with its update/data-preservation flags; no custom filesystem scan or application-data deletion is added. The [electron-builder NSIS documentation](https://www.electron.build/nsis/) describes the stable installer identity and custom include hooks.

For a future patch release, update the root package version and lockfile together, then build:

```powershell
npm version patch --no-git-tag-version
npm run test:installer
npm run build -- --publish never --config.directories.output=dist/windows-release
```

`scripts/after-pack.js` embeds that package version into the EXE's Windows file and product version fields. The installer filename, Apps registry entry, packaged package.json, and in-app version API use the same release version. The desktop/mobile SDK versions remain independent.

`npm run test:installer` builds small installers through the production NSIS configuration and welcome hook under a unique fixture app ID, GUID, process name, updater-cache name, and temporary installation directory. It verifies fresh installation, automatic discovery of the previous patch release, upgrade without specifying a directory, removal of an obsolete application file, preservation of data bytes, same-version reinstall, downgrade rejection, and uninstall with data retained. Fixture data and registry keys are then removed. The actual Sanctum installation is left unchanged.

These are local installer upgrades. The repository's GitHub update-feed fields are still placeholders; this change does not publish a release or configure automatic online delivery.
