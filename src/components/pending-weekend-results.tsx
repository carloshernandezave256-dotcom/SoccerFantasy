"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import {
  pendingWeekendForLeague,
  selectPendingWeekendFixtures,
  weekendFixtureLabel,
  type WeekendFixture,
} from "@/lib/pending-weekend-results";

const fixtureDay = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "America/Los_Angeles",
});

type Weekend = NonNullable<ReturnType<typeof pendingWeekendForLeague>>;

export function PendingWeekendResults({ weekend }: { weekend: Weekend }) {
  const [result, setResult] = useState<{ fixtures: WeekendFixture[]; error: boolean }>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    async function load() {
      try {
        const { data, error } = await supabase
          .from("league_headline_fixtures")
          .select("fixture_id,gameweek,competition,kickoff,status,home_team,away_team,home_score,away_score")
          .eq("league_id", weekend.leagueId)
          .gte("kickoff", weekend.window.startsAt)
          .lte("kickoff", weekend.window.endsAt)
          .order("kickoff");
        if (current) setResult({
          fixtures: error ? [] : selectPendingWeekendFixtures(data ?? [], weekend),
          error: Boolean(error),
        });
      } catch {
        if (current) setResult({ fixtures: [], error: true });
      }
    }
    void load();
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    const timer = window.setInterval(refresh, 120_000);
    return () => { current = false; window.clearInterval(timer); };
  }, [weekend, attempt]);

  return (
    <section className="panel fixture-list" aria-labelledby="pending-weekend-title">
      <div className="section-row">
        <div>
          <p className="eyebrow">Week {weekend.week} · {weekend.dateLabel}</p>
          <h2 id="pending-weekend-title">Weekend results</h2>
        </div>
        <span className="home-status live">Scoring pending</span>
      </div>
      <p className="score-context">These are real match results. Fantasy points and standings have not been finalized for Week {weekend.week}.</p>
      <div aria-live="polite">
        {!result ? <p className="score-context">Loading weekend fixtures…</p> : null}
        {result?.error ? (
          <p className="score-context">Couldn’t load weekend fixtures.{" "}
            <button className="secondary-button" onClick={() => { setResult(undefined); setAttempt(n => n + 1); }}>Retry</button>
          </p>
        ) : null}
        {result && !result.error && result.fixtures.length === 0 ? (
          <p className="score-context">Weekend fixtures haven’t synced yet.</p>
        ) : null}
      </div>
      {result?.fixtures.map(fixture => {
        const label = weekendFixtureLabel(fixture);
        return (
          <article key={fixture.fixture_id} className="pending-weekend-fixture">
            <p className="score-context">{fixture.competition} · {fixtureDay.format(new Date(fixture.kickoff))} · {label.status}</p>
            <div className="fixture-row">
              <span>{fixture.home_team}</span>
              <b>{label.score ?? "vs"}</b>
              <span>{fixture.away_team}</span>
            </div>
          </article>
        );
      })}
    </section>
  );
}
