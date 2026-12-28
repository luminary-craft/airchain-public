# Deployment Guide — Airchain

How to build the installable Windows app and move an existing setup (profiles,
history, settings) onto a production computer.

## Building the installer

```powershell
npm run dist        # builds + produces release/Airchain Setup <version>.exe (NSIS installer)
npm run dist:dir    # builds + produces release/win-unpacked/ (no installer; fast smoke tests)
```

Requirements on the build machine:

- Node + npm with this repo's `node_modules` installed
- Visual Studio Build Tools with Windows SDK (electron-builder rebuilds
  `better-sqlite3` against the packaged Electron's ABI via `npmRebuild`)

What the packaging config handles (see `electron-builder.yml`):

- **asarUnpack** for `better-sqlite3`, `onnxruntime-node`, and `ffmpeg-static` —
  native binaries cannot be loaded/executed from inside the asar archive
- **extraResources**:
  - `resources/models/silero_vad.onnx` → `resources/models/` (VAD detector)
  - `src/main/database/migrations/*.sql` → `resources/migrations/` — fresh
    installs create their entire schema from these files
- No code signing is configured; Windows SmartScreen may warn on first run of
  an unsigned installer (normal for internal tools)
- TODO: real app icon — `assets/icon.png` is a 1×1 placeholder, so builds
  currently use the default Electron icon

## Where the app keeps its data

Everything lives in Electron's userData directory:

| Content | File |
| --- | --- |
| Profiles, jobs, calendar/release queue, invoices | `bridge.sqlite` |
| App settings (retention, auto-export, SMTP) | `settings.json` |
| Held audio awaiting release | `holding/` |
| Logs (rotating, 10 MB) | `logs/main.log` |

The userData directory is `%APPDATA%\airchain-radio` (the app's package name; dev
runs and packaged installs currently share this path — see the warning below).

## Migrating to a new machine

Two options:

1. **Profiles only (recommended for a clean start):**
   On the old machine: Settings → Backup & Migration → *Export Profiles…* →
   copy the JSON file across → on the new machine: *Import Profiles…*.
   Import is create-only (existing profile names are skipped). **After
   importing, open each profile and re-point source/output folder paths and
   re-enter FTP/SFTP passwords** — paths are absolute paths from the old
   machine, and passwords are deliberately never written to bundle files
   (usernames are kept).

2. **Everything (profiles + job history + calendar + settings):**
   Quit the app on both machines, then copy the whole
   `%APPDATA%\airchain-radio` folder to the same location on the new machine.
   Database migrations run automatically on next launch, so an older copy is
   fine. **Stored passwords will NOT survive the copy**: they are encrypted
   with Windows DPAPI, which binds them to the original machine + Windows
   user. On the new machine the app detects this and treats them as empty —
   re-enter FTP/SFTP passwords in each profile and the SMTP password in
   Settings → Email.

## Moving to an always-on server

Use option 2 above (copy the whole data folder), not the profile export.

WHY: the profile export carries the shows and nothing else. The server would
start with no memory of what has already been downloaded or processed, so FTP
shows would fetch everything on the remote again and folder shows would
process whatever is sitting in their folders. It would also lose every held
file waiting for its release time, the tag-check history that auto-approve and
the "usual cue" check rely on, and the email settings.

Order matters, because two running copies would both process the same files:

1. On the old computer: quit Airchain from the tray icon (closing the window
   only hides it). Turn off "Open at login" first, or it will come back.
2. Copy `%APPDATA%\airchain-radio` to the same place under the server account that
   will run the app. The `Cache`, `Code Cache`, `GPUCache` and `*.bak` items
   can be left out. `holding\` must come along: it is the held audio.
3. Install on the server and start it. Held files are found in the new holding
   folder by name, even though the stored paths name the old account.
4. Re-enter every FTP/SFTP password and the email password (they are tied to
   the old computer's Windows account and do not survive the copy).
5. In Settings, turn on "Open at login" and "Prevent sleep".
6. Check that every path the shows use is reachable from the server account.
   Network paths (`\\server\share\...`) work as they are. Anything on a drive
   letter (for example a tag file on `T:\`) needs that drive mapped for the
   server account, or the path changed to the network form.

Things to know about running unattended:

- The app is a desktop program, not a Windows service. It only runs while its
  account is logged in. Set the server to log that account in automatically
  after a restart; a disconnected Remote Desktop session is fine, a logged-off
  one stops the app.
- If a watch folder is unreachable when the app starts (share not up yet), it
  looks again every minute and starts watching when the folder appears.
- Nothing else has to be installed on the machine. FFmpeg and speech recognition
  ship inside Airchain, and audio lengths are read with that same FFmpeg. Until
  0.3.6 the app also needed a separate `ffprobe` on the machine, which a PC with
  FFmpeg installed has and a clean server does not: promos could not be tagged
  there ("Cannot find ffprobe" in the log).
- A watch folder means that folder only. Files in folders inside it, such as
  `INBOX\Tagged Promos`, are ignored (since 0.3.6), so a hand-tagged copy kept
  there under the usual filename is not picked up as a new promo.
- Updates install on their own only in the 3–4 am window.

## Production behavior differences (packaged vs. dev)

- Uncaught errors never show modal dialogs; they are logged and, if email
  notifications are configured (Settings → Email), emailed at most once per
  15 minutes per distinct error.
- If the SQLite native module fails to load, the app shows one fatal dialog
  and quits rather than silently running without persistence.
- A second launch of the app focuses the existing window instead of starting
  a duplicate engine (single-instance lock).

## Warnings / known gaps

- **Do not run a dev instance (`npm run dev`) and the installed app at the
  same time.** They share the same userData/database; the single-instance
  lock protects new builds against each other, but a pre-lock instance won't
  participate.
- Passwords are encrypted at rest (Electron `safeStorage` → Windows DPAPI):
  FTP/SFTP passwords inside `bridge.sqlite` and the SMTP password in
  `settings.json`. Pre-existing plaintext values are upgraded automatically on
  first launch. Exported profile bundles never contain passwords at all.
  DPAPI ciphertext is only readable by the same Windows user on the same
  machine — that's the point, but it's also why full userData copies need
  passwords re-entered (see migration section).
- Windows may prompt the firewall on first run (FTP/SFTP + SMTP traffic).
