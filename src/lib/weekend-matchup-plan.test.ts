import { describe, expect, it } from "vitest";
import { planWeekendMatchupCarry } from "./weekend-matchup-plan";
const calendar = {
  competition: "Premier League", skippedWeek: 13, firstDestinationWeek: 14,
  firstWeekendFriday: "2026-12-11T00:00:00Z", minimumOfficialRound: 15,
};
const pairing = (id: string, gameweek: number, status = "scheduled") => ({
  id, gameweek, status, home_user_id: id + "a", away_user_id: id + "b",
});
const fixture = (fixtureId: number, officialRound: number, date: string, competition = calendar.competition) => ({
  fixtureId, officialRound, kickoff: date + "T19:00:00Z", competition,
});
const fixtures = [
  fixture(1, 13, "2026-12-02"), fixture(2, 13, "2026-12-03"),
  fixture(3, 14, "2026-12-05"), fixture(4, 14, "2026-12-06"),
  fixture(5, 15, "2026-12-12"), fixture(6, 15, "2026-12-13"),
  fixture(7, 15, "2026-12-14"), fixture(8, 15, "2026-12-15"), // same-round Tuesday
  fixture(9, 16, "2026-12-15"), fixture(10, 16, "2026-12-16"), // standalone
  fixture(11, 16, "2026-12-21"), // lone make-up must not claim the weekend
  fixture(12, 17, "2026-12-19"), fixture(13, 17, "2026-12-20"),
  fixture(14, 16, "2026-12-11", "La Liga"), // before first EPL kickoff
  fixture(20, 16, "2026-12-13", "La Liga"),
  fixture(15, 17, "2026-12-15", "La Liga"), // unrelated midweek
];
const matchups = [
  pairing("final", 12, "final"), pairing("original", 13, "live"), pairing("later", 14),
];

describe("weekend-only matchup carry", () => {
  it("keeps the original opponents, anchors Week 14 to the confirmed Friday, and filters standalone rounds", () => {
    const [first, second] = planWeekendMatchupCarry(calendar, matchups, fixtures, new Set([12]));
    expect(first).toMatchObject({sourceWeek:13, gameweek:14, officialRound:15,
      freezeAt:"2026-12-11T19:00:00.000Z",
      fixtureIds:[5,6,7,8,14,20],
      pairings:[{id:"original", home_user_id:"originala", away_user_id:"originalb"}]});
    expect(second).toMatchObject({sourceWeek:14, gameweek:15, officialRound:17, fixtureIds:[12,13]});
  });
  it("does not silently replace a settled, started or missing schedule", () => {
    expect(() => planWeekendMatchupCarry(calendar, matchups, fixtures, new Set([13]))).toThrow(/settled/);
    expect(() => planWeekendMatchupCarry(calendar, [...matchups, pairing("started", 15, "live")], fixtures, new Set())).toThrow(/started/);
    expect(() => planWeekendMatchupCarry(calendar, matchups.slice(2), fixtures, new Set())).toThrow(/were not found/);
    expect(() => planWeekendMatchupCarry(calendar, matchups, fixtures.filter(f => f.officialRound !== 17), new Set())).toThrow(/enough known weekends/);
  });
  it("stops on two primary rounds competing for one weekend", () => {
    expect(() => planWeekendMatchupCarry(calendar, matchups, [
      ...fixtures, fixture(16, 18, "2026-12-18"), fixture(17, 18, "2026-12-19"),
    ], new Set())).toThrow(/overlap/);
  });
});

it("preserves all 30 remaining pairings across the observed holiday calendar", () => {
  const source = Array.from({length: 6}, (_, i) => Array.from({length: 5}, (_, j) =>
    pairing(`p${i}-${j}`, i + 13, i === 0 ? "live" : "scheduled"))).flat();
  const primaryDates = [
    [15, "2026-12-12", "2026-12-14"], [16, "2026-12-19", "2026-12-21"],
    [17, "2026-12-26", "2026-12-27"], [18, "2026-12-29", "2026-12-30"],
    [19, "2027-01-02", "2027-01-03"], [20, "2027-01-05", "2027-01-06"],
    [21, "2027-01-16", "2027-01-17"], [22, "2027-01-23", "2027-01-24"],
  ] as const;
  const holiday = primaryDates.flatMap(([round, a, b]) => [
    fixture(round * 10, round, a), fixture(round * 10 + 1, round, b),
  ]);
  const earlyItaly = {fixtureId: 301, officialRound: 16, competition: "Serie A", kickoff: "2026-12-18T17:30:00Z"};
  const plan = planWeekendMatchupCarry(calendar, source, [
    ...holiday, earlyItaly, fixture(302, 16, "2026-12-20", "Serie A"),
    fixture(303, 13, "2026-12-11", "Bundesliga"), fixture(304, 13, "2026-12-13", "Bundesliga"),
  ], new Set([12]));
  expect(plan.map(p => [p.sourceWeek, p.gameweek, p.officialRound])).toEqual([
    [13,14,15],[14,15,16],[15,16,17],[16,17,19],[17,18,21],[18,19,22],
  ]);
  expect(plan[1].freezeAt).toBe("2026-12-18T17:30:00.000Z");
  expect(plan[1].fixtureIds).toContain(301);
  expect(plan.flatMap(p => p.pairings)).toEqual(source.map(({id,home_user_id,away_user_id}) =>
    ({id,home_user_id,away_user_id})));
});
