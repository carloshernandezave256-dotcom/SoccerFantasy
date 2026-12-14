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
