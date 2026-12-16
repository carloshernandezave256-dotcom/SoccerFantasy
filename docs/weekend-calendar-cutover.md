# Weekend-only league calendar and Week 14 cutover

This branch is a **staged, opt-in** change. Applying its schema alone neither
remaps an active league nor edits a score. Do not publish this as a complete
repair. Do not write production data from the TypeScript planner: it only
generates a candidate schedule.

## Verified December recovery facts

- December 1–3 is an expressly skipped standalone midweek. All five original
  fantasy Week 13 matchups are provisional; none is finalized. Keep their
  original home/away identities; do not carry their scores. No separate
  December 4–7 scoring backfill was approved.
- Fantasy Week 14 is the December 11 weekend. The Premier League provider
  labels it round 15, including Liverpool–Leeds and a Monday match. The
  selected weekend rounds for all five competitions in the cache were
  Premier League 15, La Liga 16, Bundesliga 13, Ligue 1 14, and Serie A 15.
  Their eligibility still must be reconciled against provider data and the
  frozen scoring set; real scores displayed in the app are not a ledger.
- There is no Week 14 lineup snapshot or window. Current starters, captains,
  and starter order match the last saved snapshot on December 2, with no
  later editable changes. Nine teams have eleven starters; the remaining
  team has consistently saved ten, including in the already-final Week 12.
  Never fill the vacant spot or name a captain in hindsight. Recheck roster
  changes, bench order and one-week exceptions separately before persisting.
- On December 14 at approximately 10:32 a.m. Pacific, four included fixtures
  were not marked terminal in the provider cache. If the provider still
  lacks current evidence later, show scoring pending; do not substitute zeros.

## Promotion gate and reversible activation

1. Build a dated map from the existing saved pairings and verified fixture
   schedule using `planWeekendMatchupCarry`. Verify the first official
   Premier League round is 15, the first fantasy entry is Week 14, all five
   original matchup IDs are preserved, settled weeks are unchanged, and every
   remaining original pairing has a destination. A schedule gap/break should
   not consume a pairing. If fixtures do not cover the remaining matchup
   schedule, hold rather than discard the last matchups.
2. Prepare a migration scoped to this league. In the same transaction, take
   the production week and league advisory locks, check that Week 13 never
   finalized and that no Week 14 result or lineup was written in the
   meantime, and record before-images of the matchup schedule and checkpoint
   for reversing the change before settlement. Mark only the approved
   midweek as skipped. Preserve raw scores and fixture evidence privately;
   they must not appear in player results, active scoring or settlement.
3. Shift existing matchup rows forward from the highest week downward to
   avoid clashes. Preserve matchup IDs, managers and venue orientation.
   Reset provisional scores from the skipped round rather than copying
   them. Open Week 14 by the reviewed calendar map, never by the equivalent
   provider round number. The historical roster lock must correspond to the
   first eligible kickoff, accounting for the configured lock offset.
   Do not retroactively accept a waiver or a lineup change.
4. Snapshot the verified saved starters and their bench priority. Retain the
   audit of the actual source capture/last edit and labels. Reject mismatched
   freeze membership, active exceptions that would have changed selections,
   or incomplete source evidence; do not silently reconstruct.
5. Rehearse on an isolated database; run the production read-only preflight
   again. Validate the public matchup screen, explicit Week 13 deep link,
   transaction window, and reconcile/settlement jobs. Only the normal
   verified scoring path may settle Week 14; compare all five matchups,
   every eligible fixture, unchanged Week 12 standings and the following
   weekend. Do not revert a final score automatically.

New standalone midweeks omit a fantasy fixture group, not a pending match
inside the weekend's selected round. A Monday or Tuesday fixture from that
same official round still counts. An opted-in calendar with no verified
next row pauses instead of silently using a provider round as the week.
Populate future verified mappings before kickoff; the planner is not yet
an automatically running calendar service.

### Verify split rounds and match the scoring set

For an opted-in calendar, a secondary competition round belongs to its
unique busiest Friday–Monday cluster, with at least two matches. An early
fixture or isolated make-up does not move the round. If the cluster is tied,
the provider does not establish a unique home: review it rather than guessing.
Only include that round's eligible fixtures in the seven-day window; a
Tuesday in the selected round stays, a standalone Tuesday does not.

The regression uses the same fixture rows for the TypeScript planner and
PostgreSQL freeze, including a split round modeled on La Liga Matchday 23.
For each live cutover, compare exact fixture IDs per competition and the first
kickoff against the planner, player display, and roster-lock time before
releasing any scores. An empty or partial scoring set is not a success.

### December 16 production preflight (read-only)

The acknowledged score and wrap journals returned HTTP 502 with no ingestion
or publication errors in the recorded summary; the blocked-gameweek entry is
the old frozen Week 13. This is not evidence of an API outage. The database
does not yet have the skip table, so the player-preview guard is not sufficient.

Production has 30 saved matchups over six source weeks (13–18). The first
six candidate weekend clusters in the current headline cache are:

| Fantasy week | Weekend begins | EPL round | First cached kickoff (UTC) |
| --- | --- | --- | --- |
| 14 | Dec 11 | 15 | Dec 11 19:30 |
| 15 | Dec 18 | 16 | Dec 18 17:30 |
| 16 | Dec 25 | 17 | Dec 26 12:30 |
| 17 | Jan 1 | 19 | Jan 1 20:00 |
| 18 | Jan 15 | 21 | Jan 15 17:30 |
| 19 | Jan 22 | 22 | Jan 22 19:30 |

These are dry-run candidates, not published deadlines. Dec 18 starts with
Serie A at 9:30 a.m. Pacific, before Bundesliga; the league lock offset is
currently zero. No Ligue 1 matches are in that cached weekend; verify the
off-week rather than filling it with an unrelated round. The holiday test
checks that 30 pairing IDs and home/away orientation survive, skipped
midweeks do not consume a pairing, and the earliest secondary-league
kickoff sets the lock anchor.

Week 14 still has seven final fixtures without complete player evidence:
1575253, 1575254, 1570489, 1570491, 1552849, 1552850 and 1557511. Five
are unmatched player identities and two have conflicting profiles. Treat
these as ingestion work, not zero-point appearances. Do not promote
calendar-only changes as a working rollover.
