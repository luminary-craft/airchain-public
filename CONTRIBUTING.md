# Contributing to Airchain

Thank you for your interest in contributing! This document provides guidelines and instructions for contributors.

## Development Setup

### Prerequisites
- **Node.js** 18.x or later
- **npm** 9.x or later
- **Git**
- **Windows** (primary development platform)

### Initial Setup

1. **Clone the repository**
   ```bash
   git clone https://github.com/<owner>/<repository>.git
   cd <repository>
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Rebuild native modules**
   ```bash
   npm run rebuild
   ```

4. **Run in development mode**
   ```bash
   npm run dev
   ```

The app will launch with hot-reload enabled for both main and renderer processes.

---

## Code Style

### Linting & Formatting

We use **ESLint** and **Prettier** to maintain consistent code style.

**Before committing:**
```bash
# Check for linting errors
npm run lint

# Auto-fix linting issues
npm run lint:fix

# Format all files
npm run format

# Check formatting without changes
npm run format:check
```

### TypeScript

- Use TypeScript for all new code
- Avoid `any` type - use `unknown` or proper types
- Define interfaces for all data structures
- Use utility types (`Partial`, `Pick`, Omit`, etc.) when appropriate

### Naming Conventions

- **Files**: `camelCase.ts` for utilities, `PascalCase.tsx` for React components
- **Components**: `PascalCase` (e.g., `ProfileEditor`)
- **Functions**: `camelCase` (e.g., `getProfile`)
- **Constants**: `UPPER_SNAKE_CASE` (e.g., `DEFAULT_TIMEOUT`)
- **Interfaces**: `PascalCase` with `I` prefix (e.g., `IShowProfile`)

---

## Project Structure

```
src/
├── main/              # Main process (Node.js)
│   ├── database/      # SQLite repositories
│   ├── engine/        # Core processing logic
│   ├── ipc/           # IPC handlers
│   └── utils/         # Main process utilities
│
├── renderer/          # Renderer process (React)
│   ├── components/    # Reusable UI components
│   ├── pages/         # Page-level components
│   ├── store/         # Zustand state stores
│   ├── theme/         # Theme definitions
│   └── utils/         # Renderer utilities
│
└── shared/            # Shared types & constants
```

---

## Development Workflow

### 1. Create a Feature Branch

```bash
git checkout -b feature/your-feature-name
```

### 2. Make Changes

- Write clean, well-documented code
- Add comments for complex logic
- Update type definitions as needed

### 3. Test Your Changes

```bash
# Run the app
npm run dev

# Build to verify no build errors
npm run build

# Run unit tests
npx vitest run
```

### 4. Lint and Format

```bash
npm run lint:fix
npm run format
```

### 5. Commit Changes

Use descriptive commit messages:

```bash
git add .
git commit -m "Add feature: description of what you did"
```

**Commit message format:**
- `Add:` New feature
- `Fix:` Bug fix
- `Update:` Modification to existing feature
- `Refactor:` Code restructuring
- `Docs:` Documentation changes
- `Style:` Code style/formatting changes

### 6. Push and Create PR

```bash
git push origin feature/your-feature-name
```

Then create a Pull Request on GitHub.

---

## Adding New Features

### Main Process Features

1. **IPC Handlers** - Add to `src/main/ipc/`
2. **Database** - Update schema in `src/main/database/`
3. **Engine Logic** - Add to `src/main/engine/`

When adding job-related operations, prefer the `jobs:*` IPC namespace (e.g. `jobs:exportCsv`).

Note: Some user-configurable operational settings are persisted to `settings.json` under Electron `userData`
(e.g. `jobs.retentionDays` for job history pruning).

**Example: Adding a new IPC handler**

```typescript
// src/main/ipc/myHandlers.ts
import { ipcMain } from "electron";

export const registerMyHandlers = (): void => {
  ipcMain.handle("my:operation", async (_event, arg) => {
    try {
      // Your logic here
      return { success: true, data: result };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });
};
```

### Renderer Features

1. **Components** - Add to `src/renderer/components/`
2. **Pages** - Add to `src/renderer/pages/`
3. **State** - Add Zustand stores to `src/renderer/store/`

**Example: Adding a new page**

```typescript
// src/renderer/pages/MyPage.tsx
import React from "react";
import { MainLayout } from "../components/layout/MainLayout";

interface MyPageProps {
  onNavigate: (path: string) => void;
}

export const MyPage: React.FC<MyPageProps> = ({ onNavigate }) => {
  return (
    <div>
      {/* Your page content */}
    </div>
  );
};
```

---

## Logging

Use the structured logger instead of `console.log`:

```typescript
// Main process
import { logger } from "../utils/logger";

logger.info("Processing started", { profileId: 1 });
logger.error("Failed to process", error);

// Renderer process
import { logger } from "../utils/logger";

logger.debug("Component mounted", { componentName: "Dashboard" });
```

---

## Database Changes

### Adding a New Table

1. Update `src/main/database/connection.ts` with schema
2. Create a repository in `src/main/database/repositories/`
3. Add TypeScript interface in `src/shared/types.ts`

**Important:** We don't have migrations yet, so database changes will require manual migration.

---

## Testing

### Manual Testing Checklist

- [ ] App launches without errors
- [ ] All navigation works
- [ ] Profile CRUD operations work
- [ ] File processing completes successfully
- [ ] Theme switching works
- [ ] Settings persist across restarts

### Future: Automated Testing

We plan to add:
- Unit tests (Jest/Vitest)
- E2E tests (Playwright)
- Integration tests

---

## Common Issues

### Native Module Build Errors

If you see errors related to `better-sqlite3`:

```bash
npm run rebuild
```

### App Won't Start

1. Delete `node_modules` and `package-lock.json`
2. Run `npm install`
3. Run `npm run rebuild`
4. Try `npm run dev` again

### Hot Reload Not Working

Restart the dev server:
```bash
# Press Ctrl+C to stop
npm run dev
```

---

## Code Review Guidelines

When reviewing PRs, check for:

- [ ] Code follows style guidelines
- [ ] TypeScript types are properly defined
- [ ] No `console.log` statements (use logger)
- [ ] No hardcoded values (use constants/config)
- [ ] IPC handlers return `{ success, data?, error? }`
- [ ] Error handling is present
- [ ] No memory leaks (event listeners cleaned up)

---

## Database Migrations

### What Are Migrations?

Migrations are version-controlled changes to your database schema. Instead of manually modifying the database structure, you write migration files that automatically apply changes.

**Benefits:**
- Changes are tracked and reversible
- Everyone's database stays in sync
- Safe updates when deploying to production

### Creating a New Migration

1. **Create a new SQL file** in `src/main/database/migrations/`
2. **Name it with a number**: `002_your_description.sql` (next number after last migration)
3. **Write your SQL changes**

**Example: Adding a priority field to profiles**

Create file: `002_add_priority_field.sql`

```sql
-- Migration 002: Add priority field to profiles
-- Created: 2026-01-21
--
-- Description:
-- Adds a priority field to profiles so users can prioritize which profiles run first

ALTER TABLE profiles ADD COLUMN priority INTEGER DEFAULT 1;
```

### How Migrations Work

1. **On App Start**: The migrator checks the `migrations` table
2. **Finds New Migrations**: Compares existing migrations to migration files
3. **Runs Pending Migrations**: Executes new migrations in order (001, 002, 003...)
4. **Records Success**: Adds entry to `migrations` table

### Migration Best Practices

✅ **DO:**
- Use incrementing numbers (001, 002, 003...)
- Add comments explaining WHY the change is needed
- Test migrations on a copy of your database first
- Make migrations reversible when possible

❌ **DON'T:**
- Modify existing migration files after they've been run
- Delete migration files
- Skip numbers (001, 002, 004... ❌)

### Testing Migrations

**Option 1: Test Database**
```bash
# Backup your database first!
cp bridge.sqlite bridge.sqlite.backup

# Run the app - migrations run automatically
npm run dev

# If something breaks, restore backup
cp bridge.sqlite.backup bridge.sqlite
```

**Option 2: Fresh Database**
```bash
# Delete database to start fresh
rm bridge.sqlite

# Run app - all migrations run from scratch
npm run dev
```

### Example Migrations

**Adding a column:**
```sql
-- Migration 003: Add email to profiles
ALTER TABLE profiles ADD COLUMN email TEXT;
```

**Creating an index:**
```sql
-- Migration 004: Index profiles by priority
CREATE INDEX IF NOT EXISTS idx_profiles_priority ON profiles(priority);
```

**Adding a table:**
```sql
-- Migration 005: Add notes table
CREATE TABLE notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL,
  note TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
);
```

### Troubleshooting

**Migration fails:**
1. Check the error message in console
2. Fix the SQL in the migration file
3. Delete the entry from `migrations` table
4. Restart app to re-run

**Migration already applied:**
- Migrations only run once
- Check `migrations` table to see what's been applied
- Create a new migration file for new changes

---

## Need Help?

- Review the [ARCHITECTURE.md](./ARCHITECTURE.md) for system design
- Check existing code for examples
- Open an issue for questions

---

**Happy coding! 🚀**
