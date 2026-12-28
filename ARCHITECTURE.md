# Architecture Overview

> **Interactive module map:** open [`docs/architecture/architecture-map.html`](./docs/architecture/architecture-map.html)
> in a browser for all 120 components, their real import edges, and twelve traced
> runtime flows. Agents should read the machine-readable
> [`docs/architecture/architecture-graph.json`](./docs/architecture/architecture-graph.json)
> instead. Both are checked against `src/` by `src/test/architectureGraph.test.ts`,
> so they fail loudly rather than drifting. Rebuild with `npm run arch:build`;
> check for drift alone with `npm run arch:check`.
>
> The overview below is the three-paragraph version and is intentionally coarser.

## System Design

Airchain is an Electron application for automated audio processing and distribution. It monitors FTP/SFTP servers and local folders, processes audio files through an FFmpeg pipeline, injects metadata, and outputs production-ready files.

### High-Level Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                      Electron App                            │
├──────────────────────┬──────────────────────────────────────┤
│   Main Process       │        Renderer Process               │
│   (Node.js)          │        (React/TypeScript)             │
│                      │                                       │
│  ┌──────────────┐    │   ┌─────────────────────────┐        │
│  │ Profile      │    │   │  Dashboard               │        │
│  │ Engine       │    │   │  Profile Editor          │        │
│  ├──────────────┤    │   │  Calendar View           │        │
│  │ Job Queue    │    │   └─────────────────────────┘        │
│  │ FTP Poller   │    │                                       │
│  │ File Watcher │    │   ┌─────────────────────────┐        │
│  │ Processing   │    │   │  Theme System            │        │
│  │ Metadata     │    │   │  State Management        │        │
│  └──────────────┘    │   └─────────────────────────┘        │
│                      │                                       │
│  ┌──────────────┐    │          IPC Bridge                  │
│  │ SQLite       │◄───┼──────────────────────────────────────┤
│  │ Database     │    │                                       │
│  └──────────────┘    │                                       │
└──────────────────────┴──────────────────────────────────────┘
         │                           │
         │                           │
    ┌────▼────┐                 ┌───▼────┐
    │ FFmpeg  │                 │ Theme  │
    │ Binary  │                 │ Files  │
    └─────────┘                 └────────┘
```

## Core Components

### Profile Engine
Central orchestrator managing show profiles, watchers, pollers, and job queue.

### Job Queue
Manages concurrent processing with SQLite persistence for job history.

### Job History & Operations
Job history is persisted in the `jobs` table and exposed to the UI through IPC.

Operational features built on top of this history:

- **Retention & pruning**: Jobs older than `jobs.retentionDays` are pruned on app startup and then daily.
- **CSV export**: The Dashboard can export recent jobs to a user-selected CSV file (bounded query for safety).
- **Per-job timeline**: A stitched view across `jobs`, `download_history`, and `release_queue` to help debug “Download → Process → Release”.

### FTP Poller
Cron-based scheduler for FTP/SFTP server polling and file downloads.

### File Watcher
Monitors local directories using `chokidar` for new files.

### Processing Pipeline
FFmpeg-based audio normalization, trimming, compression, and metadata injection.

### IPC Communication
Type-safe communication between main and renderer processes.

Job Operations IPC (examples):

- `jobs:pruneOlderThanDays`
- `jobs:exportCsv`
- `jobs:getTimeline`

Settings are persisted in the Electron `userData` directory as `settings.json`.

### Theme System
One design in two modes, `console-dark` and `console-light`, built from shared tokens.

---

## Project Structure

```
src/
├── main/          # Main process (Node.js)
│   ├── database/  # SQLite repositories
│   ├── engine/    # Processing engine
│   ├── ipc/       # IPC handlers
│   └── utils/     # Utilities (logger, etc.)
├── renderer/      # Renderer process (React)
│   ├── components/
│   ├── pages/
│   ├── store/     # Zustand state
│   ├── theme/     # Theme system
│   └── utils/
└── shared/        # Shared types
```

---

**For detailed architecture information, see [ARCHITECTURE.md](./ARCHITECTURE.md) in the repository.**
