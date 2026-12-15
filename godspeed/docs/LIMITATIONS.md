# Known limitations

These are honest constraints of the current build, not hidden features.

## Platform
- **Single device, no sync.** Data lives in one browser's IndexedDB. Moving data means downloading a backup and restoring it elsewhere. Two browsers on the same computer hold separate data.
- **Browser storage can be cleared.** If the browser evicts site data or you clear it, everything is gone. The app asks for persistent storage, but the browser decides whether to grant it (see Settings › Workspace and storage). Back up regularly.
- **Nothing runs while the app is closed.** Automations, reminders and scheduled reviews run only while a tab is open. When you return, time-based rules that were missed run once (marked "catch-up" in history). There are no push notifications.
- **Notifications are in-app only.** No email, SMS or system notifications.

## Intelligence
- **Rule-based, not machine learning.** All recommendations come from documented formulas over your own records (weights, EWMA learning, linear trends). They are explainable but they don't understand free text.
- **The scheduler is greedy with limited backtracking.** It respects fixed commitments, protected time, dependencies, deadlines and daily focus limits, and reports what it couldn't fit, but it doesn't search for a globally optimal plan.
- **Learning needs history.** Duration estimates and preferences only adjust after the configured minimum number of observations (3 by default), and adjustments are bounded.
- **Insights need data.** Analytics and insights show empty states until enough records exist. Nothing is estimated or filled in.
- **Athletics and journal make no assessments.** Readiness notes repeat what you logged (pain, soreness, sleep, load ceiling). No medical, psychological or performance diagnosis is given.

## Modules
- Calendar recurrence supports daily and weekly patterns (with intervals, weekdays, an end date and skipped dates). Monthly or "nth weekday" rules aren't supported.
- No import from external calendars (ICS), task apps or note apps. Skill trees can be exported and imported as JSON; the whole workspace through backups.
- Knowledge notes are Markdown text. Attachments and images stored inside notes aren't supported; link to them instead.
- Grading uses weighted categories with percentages. Letter-grade scales, GPA conversion and credit weighting aren't modelled.
- Example data is generated relative to the day it is created. Reset it from Settings to move it to today.

## Build
- The main JavaScript bundle is about 700 KB (about 220 KB gzipped). Every module except the Command Centre is loaded on demand, and the service worker caches everything after the first visit.
- E2E tests were run in Chromium only. Firefox and Safari were not tested.
