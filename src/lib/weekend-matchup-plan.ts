import { fixturesForFantasyWeek, type CompetitionRoundFixture } from "./fantasy-week-window";

const dayMs = 86_400_000;

type Pairing = {
  id: string;
  gameweek: number;
  home_user_id: string;
  away_user_id: string;
  status: string;
};
type Fixture = CompetitionRoundFixture & { fixtureId: number };
type Calendar = {
  competition: string;
  skippedWeek: number;
  firstDestinationWeek: number;
  firstWeekendFriday: string;
  minimumOfficialRound: number;
};

const midnight = (ms: number) => Math.floor(ms / dayMs) * dayMs;
function weekendFriday(ms: number) {
  const dow = new Date(ms).getUTCDay();
  const offset = dow === 5 ? 0 : dow === 6 ? 1 : dow === 0 ? 2 : dow === 1 ? 3 : null;
  return offset === null ? null : midnight(ms) - offset * dayMs;
}

// Match the SQL freeze: a secondary round belongs to its unique largest
// Friday–Monday cluster (at least two matches), NOT its earliest fixture.
function secondaryWeekendHome(fixtures: readonly Fixture[], primary: string) {
  const counts = new Map<string, Map<number, number>>();
  for (const f of fixtures) {
    if (f.competition === primary) continue;
    const start = weekendFriday(Date.parse(f.kickoff));
    if (start === null) continue;
    const key = JSON.stringify([f.competition, f.officialRound]);
    const clusters = counts.get(key) ?? new Map<number, number>();
    clusters.set(start, (clusters.get(start) ?? 0) + 1);
    counts.set(key, clusters);
  }
  const homes = new Map<string, number>();
  for (const [key, clusters] of counts) {
    const [first, second] = [...clusters].sort((a, b) => b[1] - a[1]);
    if (first[1] >= 2 && first[1] > (second?.[1] ?? 0)) homes.set(key, first[0]);
  }
  return homes;
}

// Produce a read-only plan. Never infer that absent/partial schedule data is
// proof of a skipped week, reuse a postponed round, or change a settled pairing.
export function planWeekendMatchupCarry(
  calendar: Calendar,
  matchups: readonly Pairing[],
  fixtures: readonly Fixture[],
  finalizedWeeks: ReadonlySet<number>,
) {
  const { skippedWeek, firstDestinationWeek, competition, minimumOfficialRound } = calendar;
  const start = Date.parse(calendar.firstWeekendFriday);
  if (!Number.isFinite(start) || midnight(start) !== start || weekendFriday(start) !== start
      || firstDestinationWeek !== skippedWeek + 1) {
    throw new Error("The carry must begin on the confirmed Friday in the next fantasy week.");
  }
  if (finalizedWeeks.has(skippedWeek) || finalizedWeeks.has(firstDestinationWeek)) {
    throw new Error("The source or destination is already settled.");
  }
  const pending = matchups.filter(pair => pair.gameweek >= skippedWeek);
  if (!pending.length || !pending.some(pair => pair.gameweek === skippedWeek)) {
    throw new Error("The saved pairings for the skipped week were not found.");
  }
  if (pending.some(pair =>
    finalizedWeeks.has(pair.gameweek) || pair.status === "final" ||
    (pair.gameweek > skippedWeek && pair.status !== "scheduled")
  )) throw new Error("A later pairing has already started or settled.");
  if (new Set(pending.map(pair => pair.id)).size !== pending.length) {
    throw new Error("Duplicate matchup records in the schedule.");
  }

  // Use the dominant Friday–Monday cluster, not the round's earliest
  // kickoff. A lone Monday make-up or an early reschedule must not turn
  // an otherwise standalone midweek into a fantasy round (or vice versa).
  const groups = new Map<number, Map<number, number>>();
  for (const fixture of fixtures) {
    if (fixture.competition !== competition || fixture.officialRound < minimumOfficialRound) continue;
    const friday = weekendFriday(Date.parse(fixture.kickoff));
    if (friday === null) continue;
    const clusters = groups.get(fixture.officialRound) ?? new Map<number, number>();
    clusters.set(friday, (clusters.get(friday) ?? 0) + 1);
    groups.set(fixture.officialRound, clusters);
  }
  const windows = new Map<number, { round: number; count: number }>();
  for (const [round, clusters] of groups) {
    const [[friday, count], runnerUp] = [...clusters].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    if (count < 2 || runnerUp?.[1] === count || friday < start) continue;
    const previous = windows.get(friday);
    if (previous) throw new Error("Two calendar rounds overlap the same weekend.");
    windows.set(friday, { round, count });
  }
  const weekendDates = [...windows.keys()].sort((a, b) => a - b);
  if (weekendDates[0] !== start || windows.get(start)?.round !== minimumOfficialRound) {
    throw new Error("The confirmed destination weekend is not fully identified.");
  }
  const sourceWeeks = [...new Set(pending.map(pair => pair.gameweek))].sort((a, b) => a - b);
  if (sourceWeeks.length > weekendDates.length) {
    throw new Error("There are not enough known weekends to preserve all remaining pairings.");
  }
  const ids = new Set<number>();
  const secondaryHomes = secondaryWeekendHome(fixtures, competition);
  return sourceWeeks.map((sourceWeek, index) => {
    const friday = weekendDates[index];
    const { round } = windows.get(friday)!;
    const gameweek = firstDestinationWeek + index;
    if (finalizedWeeks.has(gameweek)) throw new Error("The destination was already settled.");
    const window = {
      startsAt: new Date(friday).toISOString(),
      endsAt: new Date(friday + 7 * dayMs - 1).toISOString(),
    };
    const eligible = fixtures.filter(f => f.competition === competition ||
      secondaryHomes.get(JSON.stringify([f.competition, f.officialRound])) === friday);
    const selected = fixturesForFantasyWeek(eligible, window, { [competition]: round });
    const selectedIds = selected.map(f => f.fixtureId);
    if (new Set(selectedIds).size !== selectedIds.length || selectedIds.some(id => ids.has(id))) {
      throw new Error("One or more fixtures would be counted twice.");
    }
    selectedIds.forEach(id => ids.add(id));
    const earliest = Math.min(...selected.map(f => Date.parse(f.kickoff)));
    if (!Number.isFinite(earliest)) throw new Error("No kickoff was identified for this weekend.");
    const freezeAt = new Date(earliest).toISOString();
    return {
      sourceWeek, gameweek, officialRound: round, window, freezeAt, fixtureIds: selectedIds,
      // Preserve home/away and matchup identity; do not carry any score or
      // status from the excluded round.
      pairings: pending.filter(p => p.gameweek === sourceWeek).map(p => ({
        id: p.id, home_user_id: p.home_user_id, away_user_id: p.away_user_id,
      })),
    };
  });
}
