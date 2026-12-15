# GODSPEED OS architecture

## Overview

GODSPEED OS is a client-only single-page app. There is no backend: the browser is the runtime and IndexedDB is the database. The code is organised in four layers, and each layer only calls the one below it.

```
UI  (src/app, src/components, src/modules/*)        React 19, Tailwind v4, Radix primitives, Zustand for UI state
 │   reads with useLiveQuery, writes through repositories or Core services
Core services (src/core/service.ts, commands.ts, automationRuntime.ts)
 │   build a context, run engines, store recommendations and decisions, run automations
Engines (src/core/engines/*)                          pure functions, no I/O, unit-tested
 │
Data (src/db/*)                                       Dexie 4 schema, repositories, backup, integrity
```

## Stack

| Concern | Choice |
| --- | --- |
| Build | Vite 8, TypeScript 7 (strict) |
| UI | React 19, Tailwind CSS v4 (`@theme` tokens in `src/styles.css`), Radix primitives wrapped in `src/components/ui.tsx`, lucide icons |
| State | Dexie live queries for data, Zustand (`src/app/store.ts`) for UI state only (dialogs, toasts, sidebar) |
| Storage | Dexie 4 over IndexedDB |
| Graphs | React Flow (`@xyflow/react`) for skill trees |
| Charts | Recharts, colours validated for the dark surface |
| Markdown | marked, sanitised with DOMPurify |
| Command palette | cmdk |
| Offline | vite-plugin-pwa (Workbox precache of every asset, navigation fallback) |
| Tests | Vitest with fake-indexeddb (unit and integration), Playwright (end to end against the production build) |

## Data layer (`src/db`)

- `types.ts`: one TypeScript model shared by every module (32 tables). Every entity has `id`, `createdAt` and `updatedAt`. Cross-module links use a shared `TaskLinks` shape (goal, objective, milestone, project, project item, subject, academic record, skill, note).
- `db.ts`: Dexie schema (version 1) and the list of tables. Two databases with the same schema:
  - `godspeed-os`: your data
  - `godspeed-os-example`: generated example data
  The choice is stored in `localStorage['godspeed.workspace']`; switching reloads the app, so the two can never mix.
- `repo/*`: repositories are the **only write path**. Each write validates input, stamps timestamps, records an activity-log entry and emits a domain event. Derived state is recomputed in the same place: milestone and goal progress when linked tasks change, skill states when prerequisites or mastery change, and study-task deadlines when an academic due date moves.
- `backup.ts`:
  - full JSON export
  - validation (format, schema version, keys, duplicates)
  - restore preview (new vs overlapping records per table)
  - restore in replace or merge mode (merge keeps the newer `updatedAt`)
  - CSV exports
  - selective deletion by data group
  - integrity check and repair (dangling links, orphans, cycles, duplicate routine occurrences)
- `sample.ts`: example data, written only to the example database.

## Events and automation

`src/core/events.ts` is a small in-process bus. Event types:

- `task.created`, `task.updated`, `task.completed`, `task.deleted`
- `calendar.updated`
- `milestone.completed`
- `skill.unlocked`, `skill.mastered`
- `project.updated`, `academic.updated`, `athletic.logged`
- `data.changed`

Each event carries a `depth`: 0 for something you did, at least 1 when an automation caused it.

`src/core/automationRuntime.ts` subscribes to the bus and also polls time-based triggers (deadline approaching, inactivity, scheduled reviews) every minute while the app is open. When the app starts, it catches up on slots that were missed while it was closed. Its safety rules are:

- Chain depth is capped at 3, so automations can't trigger each other indefinitely.
- A dedupe key per rule, trigger and record stops the same rule firing twice.
- Each rule has a cooldown.
- A circuit breaker stops automations after 30 runs in one minute.
- Actions that change records (for example updating a milestone metric), and any action marked "ask first", wait in an approval queue.
- Every run is recorded in the execution history.

## GODSPEED Core engines (`src/core/engines`)

All eight engines are deterministic functions over a `ContextSnapshot`. None of them make network calls.

| Engine | File | What it does |
| --- | --- | --- |
| Context | `context.ts` | Loads every relevant table into one snapshot: open tasks, events, protected time, energy, free windows, workload |
| Priority | `priority.ts` | Weighted score from deadline urgency, importance, goal alignment, dependency impact, context fit and age (weights editable, normalised to 100%). Excludes done, blocked and unavailable tasks and records each factor's contribution |
| Scheduling | `scheduling.ts` | Places tasks into free windows around fixed commitments and protected time. Respects dependencies, deadlines, splitting and the daily focus cap, uses bounded backtracking, and reports conflicts and anything it could not place |
| Decision | `decision.ts` | Picks up to three next actions for right now (time available, energy, protected time). Always considers rest and explains each option |
| Goal | `goal.ts` | Dependency graphs, cycle detection, topological order, bottlenecks, weighted milestone, objective and goal progress, and skill prerequisites and mastery rules |
| Adaptive learning | `learning.ts` | EWMA (α configurable) of actual vs estimated durations, preferred hours, postponement and acceptance rates. Needs a minimum number of observations, keeps adjustments within bounds, and lets explicit settings override inferred values |
| Insight | `insight.ts` | Rolling averages, linear trends, estimation, scheduling and deadline accuracy, and weighted grades. Produces insights only when enough data exists |
| Automation | `automation.ts` | Condition evaluation (AND, OR, NOT, typed comparisons), templates, placeholder filling, gating, review-slot maths |

`service.ts` connects the engines to storage: next action, plan generation and application, study-session recommendation, weekly review, and responses to recommendations (which feed learning). `commands.ts` exposes the same functions as Core commands in the command palette.

## UI

- `src/app/Shell.tsx`:
  - desktop sidebar; mobile top bar with bottom navigation and a "More" sheet
  - global command palette (⌘K), quick capture (⌘J, inline syntax `!importance ~estimate #tag @date`), task editor, completion dialog, notifications, focus timer, confirm dialog, toasts
- `src/app/App.tsx`: hash routes. Every module except the Command Centre is lazy-loaded. A gate sends a new real workspace to `/onboarding` once.
- `src/modules/*`: one folder per module:
  - command, planner, core, objectives, skills, projects
  - academics, athletics, knowledge, journal
  - automation, analytics, settings, onboarding

## Significant decisions

1. **Local-first, no backend.** Privacy, offline use and zero running cost. The cost is no sync (see LIMITATIONS.md).
2. **Repositories as the single write path.** Keeps activity logs, events and derived progress consistent no matter which module made the change.
3. **Engines are pure.** They can be tested without a browser and their output can be explained. Persistence happens only in services.
4. **Two separate databases for example and real data.** Example data can never leak into your records or analytics.
5. **Greedy scheduler with bounded backtracking**, not a solver. It is predictable and fast on a phone, and its explanations say when it couldn't fit something.
6. **Snapshots only for the real current day.** Progress history is never backfilled with invented values.
7. **Automation runs in the page.** No background service means no hidden activity; missed time-based triggers catch up on the next launch, and those runs are marked as catch-up.
