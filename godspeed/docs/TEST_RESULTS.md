# Test results

Every result below was produced by actually running the command on 15 December 2026. The environment was Linux, Node 22.23, Vitest 5.1, Playwright 1.63 and Chromium. Nothing listed here was skipped or assumed.

## Summary

| Check | Command | Result |
| --- | --- | --- |
| Type check | `npm run typecheck` | Passed, no errors |
| Unit and integration tests | `npx vitest run` | **55 of 55 passed** (3 files) |
| Production build | `vite build` (part of `npm run test:e2e`) | Succeeded. Main chunk 697 KB (217 KB gzipped); modules are split into separate chunks |
| Browser end-to-end tests | `npm run test:e2e` | **7 of 7 passed**, run on desktop Chromium (1366×860) and the Pixel 7 profile |

## QA checklist from the specification

The QA list in the specification maps to these automated tests. Unit and integration tests are marked U, Playwright tests are marked E.

| Requirement | Covered by |
| --- | --- |
| Data persists after restart | U: "data persists after the database is closed and reopened". E: onboarding and capture tests reload the page and check the data again |
| Deadline changes update urgency | U: "raises urgency when a deadline moves closer"; "deadline changes update urgency; academic due date propagates to study tasks" |
| Blocked tasks excluded from recommendations | U: "excludes completed, blocked and unavailable tasks…"; "blocked tasks are excluded from recommendations"; Decision Engine "excludes blocked tasks…" |
| Schedules respect fixed commitments and protected time | U: "respects fixed commitments and protected time"; "never schedules into sleep…"; "applied schedules respect fixed commitments and protected time" |
| Conflicts are reported | U: "detects overlapping fixed commitments as hard conflicts"; "does not report protected time inside a commitment as a conflict" |
| Prerequisites unlock skills | U: "unlocks skills whose prerequisites are mastered"; "prerequisites unlock skills; circular prerequisites are rejected; mastery needs evidence" |
| Circular dependencies rejected | U: Goal Engine "rejects circular dependencies"; "rejects circular task dependencies" |
| Linked tasks update other modules | U: "linked task completion updates milestone and goal progress without duplication"; cross-module workflow "exam → study → plan → decide → complete → learn" |
| Duration history improves estimates | U: "historical durations improve estimates toward reality"; EWMA and bounds tests |
| Automation loops prevented | U: "prevents loops, duplicates and honours cooldowns"; "runs deadline rules once (duplicate prevention) and stops loops" |
| Backup restore reproduces data | U: "backup restoration reproduces saved records". E: "backup round-trip: export, wipe, restore reproduces the data"; "invalid backup files are rejected before anything changes" |
| Works offline | E: "works offline after the first visit (service worker)". The browser goes offline, the page reloads, two modules open and a new task is captured and shown |
| Mobile layouts work | E: "mobile layouts have no horizontal overflow and the bottom navigation works". All 13 routes are checked on Pixel 7 |
| No external AI requests | E: "every module opens without errors and without external requests". Every request that isn't to localhost is blocked and recorded, and the test asserts the list is empty. The onboarding and capture tests also assert no external requests |

## Unit and integration tests (55)

- engines.test.ts > Priority Engine > normalises weights to sum to 1 and defaults to spec percentages
- engines.test.ts > Priority Engine > raises urgency when a deadline moves closer
- engines.test.ts > Priority Engine > excludes completed, blocked and unavailable tasks and stores factor contributions
- engines.test.ts > Priority Engine > handles missing data with neutral context and zero deadline urgency
- engines.test.ts > Priority Engine > ranks a goal-linked task above an identical unlinked one
- engines.test.ts > Scheduling Engine > respects fixed commitments and protected time
- engines.test.ts > Scheduling Engine > keeps routine occurrences at their preferred time ahead of ranked work
- engines.test.ts > Scheduling Engine > does not report protected time inside a commitment as a conflict
- engines.test.ts > Scheduling Engine > never schedules into sleep and reports tasks that cannot fit
- engines.test.ts > Scheduling Engine > splits splittable tasks across windows when allowed
- engines.test.ts > Scheduling Engine > places prerequisites before dependents
- engines.test.ts > Scheduling Engine > detects overlapping fixed commitments as hard conflicts
- engines.test.ts > Scheduling Engine > backtracks to fit a deadline-bound task ahead of lower-priority work
- engines.test.ts > Decision Engine > returns up to three options with reasoning and always considers rest
- engines.test.ts > Decision Engine > excludes blocked tasks and recommends rest during protected time
- engines.test.ts > Decision Engine > applies the hard time constraint for non-splittable tasks
- engines.test.ts > Goal Engine > rejects circular dependencies
- engines.test.ts > Goal Engine > unlocks skills whose prerequisites are mastered
- engines.test.ts > Goal Engine > does not equate practice or tasks with mastery
- engines.test.ts > Goal Engine > computes weighted milestone progress from real data
- engines.test.ts > Goal Engine > finds bottlenecks
- engines.test.ts > Adaptive Learning Engine > uses the EWMA formula with alpha
- engines.test.ts > Adaptive Learning Engine > requires enough observations and bounds the adjustment
- engines.test.ts > Adaptive Learning Engine > historical durations improve estimates toward reality
- engines.test.ts > Adaptive Learning Engine > explicit preferences override inferred values
- engines.test.ts > Automation Engine > evaluates AND / OR / NOT
- engines.test.ts > Automation Engine > prevents loops, duplicates and honours cooldowns
- engines.test.ts > Automation Engine > finds the most recent review slot
- engines.test.ts > Insight Engine > computes rolling averages, slopes and trends
- engines.test.ts > Insight Engine > reports duration accuracy only with enough data, using real values
- engines.test.ts > Insight Engine > computes weighted grades from configured weights
- engines.test.ts > Calendar and capture helpers > expands weekly recurrences and overnight protected time
- engines.test.ts > Calendar and capture helpers > finds overlaps and subtracts busy intervals
- engines.test.ts > Calendar and capture helpers > parses quick capture syntax
- integration.test.ts > Cross-module workflow: exam → study → plan → decide → complete → learn > runs end to end on shared records
- integration.test.ts > Deadlines and urgency > deadline changes update urgency; academic due date propagates to study tasks
- integration.test.ts > Deadlines and urgency > blocked tasks are excluded from recommendations
- integration.test.ts > Deadlines and urgency > rejects circular task dependencies
- integration.test.ts > Calendar, protected time and scheduling > applied schedules respect fixed commitments and protected time
- integration.test.ts > Skills and objectives > prerequisites unlock skills; circular prerequisites are rejected; mastery needs evidence
- integration.test.ts > Skills and objectives > linked task completion updates milestone and goal progress without duplication
- integration.test.ts > Automation > runs deadline rules once (duplicate prevention) and stops loops
- integration.test.ts > Automation > scheduled reviews only run for slots the rule was around for, and catch up after the app was closed
- integration.test.ts > Automation > holds record-changing actions for approval
- integration.test.ts > Persistence, backup and integrity > data persists after the database is closed and reopened
- integration.test.ts > Persistence, backup and integrity > backup restoration reproduces saved records
- integration.test.ts > Persistence, backup and integrity > integrity check finds and repairs dangling references
- integration.test.ts > Core commands > every command runs against real data without throwing
- integration.test.ts > Core commands > accepting a next action starts the task and records feedback; rejecting lowers it
- knowledge.test.ts > Markdown rendering > sanitises scripts and event handlers
- knowledge.test.ts > Markdown rendering > resolves wiki links by title and marks missing ones
- knowledge.test.ts > Markdown rendering > opens external links safely
- knowledge.test.ts > Markdown rendering > extracts keywords and plain text
- knowledge.test.ts > Knowledge search and related notes > requires every term and ranks title matches first
- knowledge.test.ts > Knowledge search and related notes > relates notes by tags and shared words, with reasons

## End-to-end tests (7)

- [desktop] › core.spec.ts:4:1 › guided setup creates only what was entered, and data survives a reload
- [desktop] › core.spec.ts:44:1 › captured task appears in the planner and Command Centre and persists after reload
- [desktop] › core.spec.ts:60:1 › backup round-trip: export, wipe, restore reproduces the data
- [desktop] › core.spec.ts:88:1 › invalid backup files are rejected before anything changes
- [desktop] › core.spec.ts:96:1 › every module opens without errors and without external requests
- [desktop] › core.spec.ts:111:1 › works offline after the first visit (service worker)
- [mobile] › mobile.spec.ts:6:1 › mobile layouts have no horizontal overflow and the bottom navigation works

## Manual checks

Screenshots of every module were taken at desktop size, and a selection at Pixel 7 size, using the example workspace. They were reviewed by eye for clipped labels, overlap and empty states. Two problems were found and fixed:

- Analytics cards overflowed on phones. The mobile e2e test now catches this.
- Finishing onboarding briefly redirected back into setup.

## Not tested

- Firefox and Safari. Only Chromium was run.
- Installing the app to a home screen on a real phone.
- Very large data sets. Performance was only checked with the example data, which has a few hundred records.
