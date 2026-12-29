# Airchain

Airchain is a Windows desktop application for broadcast radio automation. It monitors local folders or remote FTP/SFTP servers for syndicated show files, processes them through a configurable audio chain (FFmpeg), injects broadcast metadata (BWF/CART), and delivers finished files to your automation system on schedule.

> The internal package name is `airchain-radio`, which sets the data folder: `%APPDATA%\airchain-radio`. Early private versions used `%APPDATA%\the-bridge`; this version never reads or changes that folder.

**New here?** Start with [Setting up Airchain for the first time](docs/FIRST_SETUP.md).

## Features

### Ingest & Delivery Pipeline
- **File Monitoring** — Watch local/network folders or poll FTP/SFTP servers on a schedule
- **Pattern Recognition** — Visual pattern builder with date tokens (YYYY, MM, DD, …), live preview, and intelligent auto-detection from sample filenames
- **Audio Chain** — Configurable trim, EQ, compression, and EBU R128 loudness normalization
- **Metadata Injection** — BWF (Broadcast Wave Format) and CART chunk support for automation systems (WAV output only)
- **Hold & Release** — Files can be held in a holding directory and released to the automation system at the right time before airdate
- **Promo Handling** — Optional secondary promo output with its own pattern, processing, and tag-mix approval workflow (auto-approve after a clean streak; every mix is checked automatically, including by on-device speech recognition, and held for a person if a check fails)

### Operations Dashboard
- **Activity** — Live processing status per profile
- **Calendar / Mission Control** — Week and month views of expected vs. delivered episodes, with day-level diagnostics
- **To-Do** — Actionable cards for missing shows, stranded holding files (one-click re-queue), and stuck downloads (retry clears history and re-polls)
- **Diagnose Panel** — Correlates download history and release queue rows by airdate to explain why an episode didn't complete

### Weather Recorder
- Pulls NWS forecasts, composes readable scripts with phrase variety, and records voice takes with a waveform take editor (cut flubs, per-take gain, live processing preview)
- Delivers finished forecast files with tokenized filenames ({DOTW}, etc.)

### Billing & Reports (experimental)

These haven't been fully tested. Check every report against your own logs before you rely on it.

- **Invoices** — Per-airing billing with PDF generation. Known problem: invoice numbers start over when Airchain restarts (see the [user guide](docs/USER_GUIDE.md))
- **Reports** — Proof-of-airing summaries and exports
- **Music Library** — Per-cart catalog metadata, imported from CSV. No report uses it yet

### Notifications & Safety
- Email notifications (nodemailer) with rate-limited error reporting in packaged builds — no blocking error dialogs on air machines
- FTP/SFTP passwords encrypted at rest with Windows DPAPI (`enc1:` prefix; legacy plaintext migrated automatically on startup)
- Single-instance lock; FTP/SFTP connections closed cleanly on quit
- SQLite database with versioned migrations that run automatically (fresh installs build the full schema)

### Theme System
- One design in two modes, dark and light, switched in Settings

## Moving to a Dedicated Machine

Running Airchain continuously on a dedicated host — rather than a workstation —
is covered in **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**: what does and does not
survive the move, re-entering passwords, and running unattended.

> Airchain has no client/server mode. Every install is a full, independent worker
> with its own database, so two installs polling the same sources will both
> download, process, and deliver. Retire the old machine as part of any move.

## Installing on Another Computer (End Users)

Airchain ships as a standalone Windows installer — the target machine does **not** need Node.js, FFmpeg, or anything else preinstalled.

1. On a dev machine, build the installer:
   ```bash
   npm run dist
   ```
   This produces an NSIS installer in `release/` (`Airchain-Setup.exe`).
2. Copy that single `.exe` to the target computer and run it. It installs the app with FFmpeg, the SQLite engine, the VAD model, and all database migrations bundled.
3. On first launch the app creates its database and settings under `%APPDATA%\airchain-radio`.
4. Import your show profiles (see below), re-enter FTP/SFTP passwords, and configure email/settings for that machine.

> The installer is unsigned, so Windows SmartScreen may show a "Windows protected your PC" warning — click **More info → Run anyway**.

## Moving Show Profiles to Another Computer

Profiles are exported/imported from **Settings → Backup & Migration** inside the app:

1. **Old machine:** Settings → Backup & Migration → **Export Profiles…** — saves every profile (source, pattern, audio, metadata, delivery, and promo settings) to a single JSON bundle file.
2. Copy the JSON file to the new machine (USB stick, email, network share — it never contains passwords).
3. **New machine:** Settings → Backup & Migration → **Import Profiles…** — select the file.

Notes:
- **Passwords are never exported.** Usernames are kept; re-enter each FTP/SFTP password after importing.
- **Import is create-only.** Profiles whose names already exist on the target are skipped, so re-importing never overwrites anything.
- Bundles carry absolute paths (watch folders, output/holding directories). Review each imported profile and adjust paths to match the new machine's drive layout.

## Tech Stack

- **Electron 38** — Cross-platform desktop shell
- **React 18 + TypeScript + Zustand** — UI
- **electron-vite** — Build tooling
- **FFmpeg** (bundled via ffmpeg-static) — Audio processing through fluent-ffmpeg
- **better-sqlite3** — Local database for profiles, jobs, and history
- **ssh2-sftp-client / basic-ftp** — Remote file access
- **prx-wavefile** — BWF/CART metadata
- **onnxruntime-node + Silero VAD** — Voice activity detection for the weather recorder
- **pdfkit / nodemailer** — Invoice PDFs and email notifications
- **Vitest** — Test suite

## Project Structure

```
src/
├── main/                    # Electron main process
│   ├── database/            # SQLite connection, migrations, repositories
│   ├── engine/              # Processing engine
│   │   ├── audio-chain.ts   # FFmpeg filter graph builder
│   │   ├── ftp-poller.ts    # FTP/SFTP polling scheduler
│   │   ├── metadata.ts      # BWF/CART chunk injection
│   │   ├── processing.ts    # FFmpeg pipeline execution
│   │   ├── release-scheduler.ts # Hold & Release timing
│   │   └── watcher.ts       # File system watcher
│   ├── ipc/                 # All IPC handlers (registered in ipc/index.ts)
│   ├── services/            # FTP/SFTP, patterns, email, calendar, transfer, …
│   └── utils/               # Secret store (DPAPI), helpers
├── renderer/                # React frontend
│   ├── components/          # UI components (ftp/, pattern/, layout/, ui/, …)
│   ├── pages/               # Activity, Calendar, ToDo, Weather, Invoices,
│   │                        # Reports, MusicLibrary, ProfileList, Settings
│   ├── store/               # Zustand stores
│   └── theme/               # Theme system
└── shared/                  # Types shared between main and renderer
```

## Development

### Prerequisites

- Windows (DPAPI secret storage and packaging target Windows)
- Node.js 18+
- npm

### Setup

```bash
git clone <repository-url>
cd <repository>

npm install

# Rebuild native modules (better-sqlite3, onnxruntime) against Electron's ABI
npm run rebuild
```

### Everyday Commands

```bash
npm run dev        # Start with hot reload
npm run build      # Production JS bundles (out/) — must pass before commit
npm test           # Vitest suite — must pass before commit
npm run dist       # Build the Windows NSIS installer into release/
npm run dist:dir   # Unpacked packaged build (faster, for smoke-testing)
```

Note: `npm run build` prints dynamic-import warnings about `release-scheduler.ts` — these are expected and harmless.

## Configuration

### Profile Structure

Each show profile configures:

- **Source** — Local folder path or FTP/SFTP server with credentials and polling schedule
- **File Pattern** — Pattern for filtering files and extracting airdates
- **Audio Processing** — Trim, normalization, compression, EQ settings
- **Metadata** — Field mapping for BWF/CART chunks
- **Export** — Output path, format (WAV/MP3), holding directory, and release strategy
- **Promo** — Optional secondary output with different settings

### Audio Processing Chain

The processing chain order is configurable:
1. **Trim** — Remove silence or specific durations from start/end
2. **EQ** — Parametric equalization
3. **Compression** — Dynamic range compression
4. **Normalization** — EBU R128 loudness normalization

### Data Locations

| What | Where |
|---|---|
| Database, settings, logs | `%APPDATA%\airchain-radio` |
| Packaged app resources (VAD model, migrations) | install dir `resources/` |
| Installer output | `release/` (git-ignored) |

## License

[MIT](LICENSE). Bundled parts keep their own licenses, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Acknowledgments

- [prx-wavefile](https://github.com/PRX/wavefile) — BWF/CART metadata support
- [fluent-ffmpeg](https://github.com/fluent-ffmpeg/node-fluent-ffmpeg) — FFmpeg wrapper
- [ssh2-sftp-client](https://github.com/theophilusx/ssh2-sftp-client) — SFTP support
- [Silero VAD](https://github.com/snakers4/silero-vad) — Voice activity detection model
