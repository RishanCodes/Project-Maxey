# GODSPEED OS

*Your life. Your system. Your direction.*

A local-first personal operating system: planner, objectives, skill trees, projects, academics, athletics, knowledge base, journal, automation and analytics, run by eight transparent rule-based engines (GODSPEED Core). Everything is stored in your browser. There are no accounts, no servers, no API keys and no AI services.

## Requirements

- Node.js 20 or newer (built and tested with Node 22) and npm
- A Chromium, Firefox or Safari browser with IndexedDB

## Setup

```bash
cd godspeed
npm install
npm run dev          # http://localhost:5173
```

On first launch you get a short guided setup (skippable). To look around first, choose **Explore with example data**: example records live in a separate database and never mix with yours. Switch back from **Settings › Workspace and storage**.

## Production build and install

```bash
npm run build        # type-check + build to dist/
npm run preview      # serve dist/ at http://localhost:4173
```

`dist/` is a static site (relative paths, hash routing), so it can be hosted anywhere static files are served. Open it once online and the service worker caches the whole app; after that it works offline and can be installed as an app from the browser menu.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server with hot reload |
| `npm run typecheck` | TypeScript check |
| `npm test` | Unit and integration tests (Vitest with an in-memory IndexedDB) |
| `npm run test:e2e` | Builds, then runs the Playwright browser tests against the production build |
| `npm run check` | Type-check, unit tests and build |

The e2e tests use Playwright's Chromium. If it isn't installed, run `npx playwright install chromium`, or point `PW_CHROMIUM` at an existing Chromium binary.

## Your data

- Stored in IndexedDB in this browser only. Nothing is uploaded.
- **Settings › Data and backup**: download a full JSON backup, restore one (validated and previewed first, merge or replace), export CSV files, run an integrity check and repair, and delete selected data.
- Clearing site data in the browser erases everything, so keep backups.

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): structure, data model, engines and decisions
- [docs/PROGRESS.md](docs/PROGRESS.md): development checklist
- [docs/TEST_RESULTS.md](docs/TEST_RESULTS.md): what was tested and the results
- [docs/LIMITATIONS.md](docs/LIMITATIONS.md): known limitations
