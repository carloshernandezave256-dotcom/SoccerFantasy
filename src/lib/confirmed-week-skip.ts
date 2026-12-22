// Commissioner-confirmed emergency hold. Keep the season's actual fixture
// and lineup records intact until an audited calendar migration takes over.
export const week13Skip = {
  leagueId: "9dec3905-0882-46a8-a5a5-d87c79c3ac9c",
  gameweek: 13,
  nextGameweek: 14,
} as const;

export function isConfirmedSkippedWeek(leagueId: string, gameweek: number) {
  return leagueId === week13Skip.leagueId && [week13Skip.gameweek, 18].includes(gameweek);
}

type Pairing = {
  gameweek: number;
  status: string;
  home_score: string | number;
  away_score: string | number;
};

// Pending display only: do not transplant Week 13 points or update the actual
// league schedule from the browser. Never conceal or rewrite a finalized result.
export function matchupsWhileSkipIsPending<T extends Pairing>(
  leagueId: string, matchups: T[], activeWeek: number,
): T[] {
  if (leagueId !== week13Skip.leagueId || activeWeek !== week13Skip.gameweek) return matchups;
  const skipped = matchups.filter(row => row.gameweek === week13Skip.gameweek);
  const later = matchups.filter(row => row.gameweek > week13Skip.gameweek);
  if (!skipped.length || skipped.some(row => row.status === "final")) return matchups;
  if (later.some(row => row.status !== "scheduled")) {
    return matchups.filter(row => row.gameweek !== week13Skip.gameweek);
  }
  return [
    ...matchups.filter(row => row.gameweek < week13Skip.gameweek),
    ...skipped.map(row => ({
      ...row, gameweek: week13Skip.nextGameweek, status: "scheduled",
      home_score: 0, away_score: 0,
    })),
  ];
}
