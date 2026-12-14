import { expect, it } from "vitest";
import { isConfirmedSkippedWeek, matchupsWhileSkipIsPending, week13Skip } from "./confirmed-week-skip";
import { pendingWeekendForLeague } from "./pending-weekend-results";

const rows = [
  { id: "past", gameweek: 12, status: "final", home_score: 90, away_score: 84, away_user_id: "past-opponent" },
  { id: "carry", gameweek: 13, status: "live", home_score: 71, away_score: 55, away_user_id: "original-opponent" },
  { id: "carry2", gameweek: 13, status: "live", home_score: 62, away_score: 59, away_user_id: "another-original" },
  { id: "later", gameweek: 14, status: "scheduled", home_score: 0, away_score: 0, away_user_id: "other-opponent" },
];
it("shows the original pairs on Week 14 with no midweek totals or selectable Week 13", () => {
  const matchups = matchupsWhileSkipIsPending(week13Skip.leagueId, rows, 13);
  expect(matchups).toEqual([
    rows[0],
    { ...rows[1], gameweek: 14, status: "scheduled", home_score: 0, away_score: 0 },
    { ...rows[2], gameweek: 14, status: "scheduled", home_score: 0, away_score: 0 },
  ]);
  expect(pendingWeekendForLeague(week13Skip.leagueId, matchups, 13)?.week).toBe(14);
  expect(rows[1]).toMatchObject({ gameweek: 13, home_score: 71 });
});
it("does not apply a historical preview to another league or to a later window", () => {
  expect(matchupsWhileSkipIsPending("another-league", rows, 13)).toBe(rows);
  expect(matchupsWhileSkipIsPending(week13Skip.leagueId, rows, 14)).toBe(rows);
  expect(isConfirmedSkippedWeek("another-league", 13)).toBe(false);
  expect(isConfirmedSkippedWeek(week13Skip.leagueId, 14)).toBe(false);
});
it("never substitutes an existing live or finalized Week 14, or hides a finalized Week 13", () => {
  const alreadyFinal = rows.map(row => row.gameweek === 13 ? { ...row, status: "final" } : row);
  expect(matchupsWhileSkipIsPending(week13Skip.leagueId, alreadyFinal, 13)).toBe(alreadyFinal);
  const nextLive = rows.map(row => row.gameweek === 14 ? { ...row, status: "live" } : row);
  expect(matchupsWhileSkipIsPending(week13Skip.leagueId, nextLive, 13)).toEqual([nextLive[0], nextLive[3]]);
});
