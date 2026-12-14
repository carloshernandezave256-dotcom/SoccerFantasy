import { fixturesForFantasyWeek } from "./fantasy-week-window";

// Display-only exception for the league that skipped the Dec. 1–3 slate.
// The provider's round numbers, roster locks and scoring membership stay intact.
const DECEMBER_WEEKEND_RESULTS = {
  leagueId: "9dec3905-0882-46a8-a5a5-d87c79c3ac9c",
  week: 14,
  dateLabel: "Dec. 11–14",
  window: {
    startsAt: "2026-12-11T00:00:00.000Z",
    endsAt: "2026-12-17T23:59:59.999Z",
  },
  premierLeagueRound: 15,
} as const;

type MatchupState = { gameweek: number; status: string };
export type WeekendFixture = {
  fixture_id: number;
  gameweek: number;
  competition: string;
  kickoff: string;
  status: string;
  home_team: string;
  away_team: string;
  home_score: number | null;
  away_score: number | null;
};
type PendingWeekend = typeof DECEMBER_WEEKEND_RESULTS;

export function pendingWeekendForLeague(
  leagueId: string,
  matchups: readonly MatchupState[],
  activeWeek: number,
): PendingWeekend | null {
  const weekend = DECEMBER_WEEKEND_RESULTS;
  if (leagueId !== weekend.leagueId || activeWeek > weekend.week) return null;
  return matchups.some(row => row.gameweek === weekend.week && row.status !== "final")
    ? weekend
    : null;
}

export function selectPendingWeekendFixtures(
  fixtures: readonly WeekendFixture[],
  weekend: PendingWeekend,
) {
  return fixturesForFantasyWeek(
    fixtures.map(fixture => ({ ...fixture, officialRound: fixture.gameweek })),
    weekend.window,
    { "Premier League": weekend.premierLeagueRound },
  ).sort((a, b) => a.kickoff.localeCompare(b.kickoff) || a.fixture_id - b.fixture_id);
}

export function weekendFixtureLabel(fixture: WeekendFixture) {
  const status = fixture.status.trim().toUpperCase();
  if (["FT", "AET", "PEN", "FINAL"].includes(status)) {
    const score = fixture.home_score !== null && fixture.away_score !== null
      ? `${fixture.home_score}–${fixture.away_score}`
      : null;
    return { score, status: score === null ? "Final score pending" : "Final" };
  }
  const pendingStatuses: Record<string, string> = {
    PST: "Postponed", CANC: "Canceled", ABD: "Abandoned",
    NS: "Not started", TBD: "Kickoff pending", SUSP: "Suspended",
  };
  return { score: null, status: pendingStatuses[status] ?? "Result pending" };
}
