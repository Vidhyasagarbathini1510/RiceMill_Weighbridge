# Rice Mill Weighbridge - Release & Auto-Update Checklist

Update folder on the server:
`https://crusher.norissolutions.com/Rice%20mill%20autoupdatefile/`

## 1. Build a new version
1. Open `package.json` and raise `"version"` (example: `1.0.3` -> `1.0.4`).
   The number MUST be higher than the installed one, or no update is offered.
2. In the project folder run: `npm run dist:win`
3. The files are created in the `release` folder.

## 2. Upload to the server (all three, same folder)
| Order | File (from `release` folder) |
|---|---|
| 1 | `Rice Mill Weighbridge Setup <version>.exe` |
| 2 | `Rice Mill Weighbridge Setup <version>.exe.blockmap` |
| 3 | `latest.yml`  (upload this LAST) |

Do not rename the files. `latest.yml` must keep the exact `.exe` name inside it.

## 3. Check the upload
- Open `https://crusher.norissolutions.com/Rice%20mill%20autoupdatefile/latest.yml` in a browser.
  It must show text starting with `version: <new version>`. An error page means the file is in the wrong folder.
- The `.exe` address from `latest.yml` must download.

## 4. How clients get it
- Installed app checks 15 seconds after start, then every 4 hours (needs internet).
- It downloads by itself and asks the operator to restart. "Later" installs it when the app is closed.
- Manual: Settings > Software Update > Check for updates.
- Auto update can be switched off in the same screen.

## 5. Test before telling everyone
1. Install the PREVIOUS version on one PC.
2. Upload the new version to the server.
3. On that PC open Settings > Software Update > Check for updates. It must find the new version.

## Notes
- Clients on versions that could not read `latest.yml` (before 1.0.3) must be updated by hand once. After that, updates come by themselves.
- Updates never touch the database. Data stays in `%APPDATA%\ricemill-weighbridge`.
- Daily database backups are in `%APPDATA%\ricemill-weighbridge\backups` (newest 10 kept).
- Errors from the updater are in Settings > error logs (module "Updater").
