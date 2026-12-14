import { describe, expect, it } from "vitest";
import {
  pendingWeekendForLeague,
  selectPendingWeekendFixtures,
  weekendFixtureLabel,
  type WeekendFixture,
} from "./pending-weekend-results";

const leagueId = "9dec3905-0882-46a8-a5a5-d87c79c3ac9c";
const matchups = [{ gameweek: 13, status: "live" }, { gameweek: 14, status: "scheduled" }];
const weekend = pendingWeekendForLeague(leagueId, matchups, 13)!;
const liverpoolLeeds: WeekendFixture = {
  fixture_id: 1557514,
  competition: "Premier League",
  gameweek: 15,
  kickoff: "2026-12-12T15:00:00.000Z",
  status: "FT",
  home_team: "Liverpool",
  away_team: "Leeds United",
  home_score: 0,
  away_score: 0,
};

describe("pending Week 14 weekend results", () => {
  it("is private to the affected league and clears after it settles or advances", () => {
    expect(weekend.week).toBe(14);
    expect(pendingWeekendForLeague("other-league", matchups, 13)).toBeNull();
    expect(pendingWeekendForLeague(leagueId, matchups, 15)).toBeNull();
    expect(pendingWeekendForLeague(leagueId, [], 13)).toBeNull();
    expect(pendingWeekendForLeague(leagueId, [{ gameweek: 14, status: "final" }], 14)).toBeNull();
  });

  it("shows Liverpool–Leeds and the other weekend rounds, not the previous Premier League round or a new midweek round", () => {
    const fixtures = [
      { ...liverpoolLeeds, fixture_id: 1, gameweek: 14, kickoff: "2026-12-05T15:00:00.000Z" },
      { ...liverpoolLeeds, fixture_id: 2, gameweek: 14, kickoff: "2026-12-13T15:00:00.000Z" },
      liverpoolLeeds,
      { ...liverpoolLeeds, fixture_id: 3, gameweek: 16, kickoff: "2026-12-16T18:00:00.000Z" },
      { ...liverpoolLeeds, fixture_id: 4, competition: "Bundesliga", gameweek: 13, kickoff: "2026-12-11T19:30:00.000Z" },
      { ...liverpoolLeeds, fixture_id: 5, competition: "Bundesliga", gameweek: 13, kickoff: "2026-12-14T19:30:00.000Z" },
      { ...liverpoolLeeds, fixture_id: 6, competition: "Bundesliga", gameweek: 14, kickoff: "2026-12-16T19:30:00.000Z" },
    ];
    expect(selectPendingWeekendFixtures(fixtures, weekend).map(row => row.fixture_id)).toEqual([4, 1557514, 5]);
    expect(liverpoolLeeds.gameweek).toBe(15);
  });

  it("keeps a legitimate 0–0 and does not fabricate a score for missing or unplayed games", () => {
    expect(weekendFixtureLabel(liverpoolLeeds)).toEqual({ score: "0–0", status: "Final" });
    expect(weekendFixtureLabel({ ...liverpoolLeeds, away_score: null })).toEqual({ score: null, status: "Final score pending" });
    expect(weekendFixtureLabel({ ...liverpoolLeeds, status: "NS" })).toEqual({ score: null, status: "Not started" });
  });
});
