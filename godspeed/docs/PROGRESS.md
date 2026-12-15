# GODSPEED OS — Development progress (checkpoint)

Read this first to resume work. Spec: `/mnt/project-files/spec/godspeed-master-spec.md` (copy of the project instructions).
Branch: `claude/project-thread-xld6fn`. App lives in `godspeed/`. Commands: `npm run dev`, `npx tsc -p tsconfig.json --noEmit`, `npx vitest run`, `npx vite build`, `node scripts/screens.mjs <base> <out> [routes]` (AT=HH:MM fixes the clock; uses the example workspace).

## Workstreams
- [x] 1. Architecture and database — data model (`src/db/types.ts`), Dexie schema v1 (`src/db/db.ts`), repositories (`src/db/repo/*`), event bus (`src/core/events.ts`), backup/restore/integrity (`src/db/backup.ts`), all 8 engines (`src/core/engines/*`), Core service + commands + automation runtime.
- [x] 2. Design system and navigation — tokens in `src/styles.css`, primitives `src/components/ui.tsx`, shell `src/app/Shell.tsx` (sidebar, mobile bottom nav + More sheet), command palette (⌘K), quick capture (⌘J), task editor, notifications, energy picker, Command Centre with customisable widgets.
- [x] 3. Planner + Core workspace — `src/modules/planner/Planner.tsx` (day/week/month calendar, task list, inbox triage, routines), `src/modules/core/Core.tsx` (commands, live next action, pending recommendations, weekly reviews, decision history, learned preferences, automation activity, engine configuration). Routes lazy-loaded in `src/app/App.tsx`.
  - Fixes in this pass: routine occurrences anchored at their preferred time before ranked work; protected time inside a commitment no longer reported as a conflict.
- [x] 4. Objectives, skill trees, projects — `src/modules/objectives/Objectives.tsx` (goals, weighted objectives, milestones with 5 criteria types, prerequisites, metric updates, linked actions, review notes, progress history chart, blocked-objective alerts), `src/modules/skills/SkillTrees.tsx` (React Flow canvas: drag to position, connect to add prerequisite with cycle rejection, click edge to remove; node panel with states, ranks, requirements, practice, assessments, resources, history; JSON import/export), `src/modules/projects/Projects.tsx` (project list with inactivity and dependency flags, Kanban board with drag and drop, roadmap phases + timeline, features/bugs/backlog with dependencies and "make it a task", linked notes, activity).
  - Fix: progress snapshots are only written for the real current day, so backdated recomputes can't fabricate history.
- [ ] 5. Academics, athletics, knowledge, journal UI
- [ ] 6. Automation builder UI
- [ ] 7. Analytics
- [ ] 8. PWA/offline, onboarding, settings/backup UI, Playwright e2e, docs (README, architecture, test results, limitations)

## Test status
48 Vitest tests (engines + integration against fake-indexeddb) passing. Type check clean. Build OK.

## Architectural decisions
- Local-first: Dexie/IndexedDB is the only store. Two isolated databases: `godspeed-os` (real) and `godspeed-os-example` (example data), chosen via `localStorage['godspeed.workspace']`.
- Repositories (`src/db/repo`) are the only write path; they log activity and emit domain events. Engines are pure functions over a `ContextSnapshot`.
- Automation loop protection: event depth (max chain 3), dedupe keys, cooldowns, 30 runs/min circuit breaker; risky actions need approval.
- Scheduler is greedy with bounded backtracking (not optimal; it says so in its explanation).
- Every route except Command Centre is code-split with `React.lazy`.

## Next step
Workstream 5: Academics, Athletics, Knowledge, Journal.
