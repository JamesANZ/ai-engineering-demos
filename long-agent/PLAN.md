# PLAN.md: the job, broken into milestones

The agent works through these top to bottom, one per session. A box is ticked only when that milestone's tests pass.

- [ ] **M1. Calendar days.** `addCalendarDays(date, n)` returns the ISO date n days later. Tests: month and year rollovers, leap year (2028-02-28 + 1 = 2028-02-29).
- [ ] **M2. Business days.** `addBusinessDays(date, n)` skips Saturdays and Sundays. Tests: starting on a Friday, starting on a weekend, n = 0.
- [ ] **M3. Public holidays.** `addBusinessDays` also skips dates in an optional `holidays` array. Tests: a holiday mid-range, a holiday on a weekend (no double counting).
- [ ] **M4. Notice deadline.** `noticeDeadline({ served, days, type })` where type is `"calendar"` or `"business"` returns the last day to act. Tests: one per type, and a clear error for an unknown type.
- [ ] **M5. CLI.** `node --experimental-strip-types src/cli.ts 2026-12-11 30 business` prints the deadline. Tests: runs the CLI as a child process and checks the output.

## Acceptance for the whole job

All five boxes ticked, `npm test` passes, and `PROGRESS.md` has one entry per milestone.
