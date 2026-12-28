# Development Setup Guide

This guide will help you set up the development environment for "Airchain" radio automation middleware.

## Prerequisites

- **Node.js** 20.x or higher
- **npm** 10.x or higher
- **Git**
- **Windows 10/11** (primary target), macOS, or Linux
- **Visual Studio Build Tools** (Windows only, for native modules)

## Quick Start

```bash
# Clone the repository
git clone <repository-url>
cd airchain-public

# Install dependencies
npm install

# Rebuild native modules for Electron
npm run rebuild

# Start development server
npm run dev
```

## Dependencies Overview

### Runtime Dependencies

| Package | Purpose |
|---------|---------|
| `electron` | Desktop application framework |
| `react` | UI rendering |
| `zustand` | State management |
| `better-sqlite3` | Local database |
| `fluent-ffmpeg` | Audio processing orchestration |
| `ffmpeg-static` | Bundled FFmpeg binary |
| `prx-wavefile` | BWF/CART metadata injection |
| `chokidar` | File system watching |
| `node-schedule` | Cron-based scheduling |

### Development Dependencies

| Package | Purpose |
|---------|---------|
| `electron-vite` | Build tooling |
| `typescript` | Type safety |
| `@vitejs/plugin-react` | React support in Vite |
| `@electron/rebuild` | Native module rebuilding |

## Native Module Issues

### Windows

If you encounter errors with `better-sqlite3`, ensure you have:

1. **Visual Studio Build Tools** installed with "Desktop development with C++"
2. **Python 3.x** (added to PATH)

Then run:
```bash
npm run rebuild
```

### Temporary Workaround

If native module rebuild fails, the app will use an in-memory stub database. This is suitable for UI development but won't persist data across restarts.

## Project Structure

```
src/
├── main/                    # Main Process (Node.js)
│   ├── index.ts             # App entry point
│   ├── preload.ts           # Context bridge
│   ├── database/            # SQLite persistence
│   │   ├── connection.ts    # DB singleton
│   │   ├── schema.sql       # Table definitions
│   │   └── repositories/    # Data access layer
│   ├── engine/              # Processing engine
│   │   ├── profile-engine.ts
│   │   ├── watcher.ts
│   │   ├── ftp-poller.ts
│   │   ├── processing.ts
│   │   ├── audio-chain.ts
│   │   ├── metadata.ts
│   │   └── jobQueue.ts
│   ├── ipc/                 # IPC handlers
│   └── services/            # Business logic
│
├── renderer/                # Renderer Process (React)
│   ├── App.tsx              # Root component
│   ├── components/          # Reusable UI
│   │   ├── ui/              # Basic components
│   │   ├── forms/           # Form components
│   │   ├── audio/           # Audio-specific
│   │   └── layout/          # Layout components
│   ├── pages/               # Route pages
│   │   ├── Dashboard.tsx
│   │   ├── ProfileList.tsx
│   │   ├── ProfileEditor/
│   │   ├── Calendar.tsx
│   │   └── Invoices.tsx
│   ├── store/               # Zustand stores
│   └── hooks/               # Custom hooks
│
└── shared/                  # Shared code
    └── types.ts             # TypeScript interfaces
```

## Development Commands

| Command | Description |
|---------|-------------|
| `npm run dev` | Start development with hot reload |
| `npm run build` | Build for production |
| `npm run preview` | Preview production build |
| `npm run rebuild` | Rebuild native modules |

## Debugging

### Main Process
The main process logs to the terminal. Look for `[Engine]`, `[Watcher]`, `[FtpPoller]`, etc. prefixes.

### Renderer Process
Open DevTools with `Ctrl+Shift+I` (Windows/Linux) or `Cmd+Option+I` (macOS).

### Database
SQLite database is stored at:
- Windows: `%APPDATA%/airchain-radio/bridge.sqlite`
- macOS: `~/Library/Application Support/airchain-radio/bridge.sqlite`
- Linux: `~/.config/airchain-radio/bridge.sqlite`

## Troubleshooting

### "Cannot find module 'better-sqlite3'"
Run `npm run rebuild` after `npm install`.

### "ffmpeg-static binary not found"
Ensure `ffmpeg-static` is installed: `npm install ffmpeg-static`

### Window opens but shows blank
Check the terminal for renderer errors. The dev server might be on a different port.

### Tray icon not appearing
Ensure `assets/icon.png` exists and is a valid PNG image.
