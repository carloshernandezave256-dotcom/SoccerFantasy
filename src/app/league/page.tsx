"use client";
import { TeamSymbol } from "@/components/team-symbol";

import { LeagueRounds } from "@/components/league-rounds";
import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { PageShell } from "@/components/page-shell";
import { supabase } from "@/lib/supabase";
import {
  clearActiveLeagueId,
  resolveActiveLeague,
  setActiveLeagueId,
} from "@/lib/active-league";
import { isDeveloperEmail } from "@/lib/developer-auth";

type League = {
  league_id: string;
  league_name: string;
  invite_code: string;
  league_size: number;
  manager_count: number;
  team_name: string;
  is_commissioner: boolean;
  game_format: "draft" | "pack" | "auction";
  auction_style: "nomination" | "mystery" | null;
};
type Manager = { draft_slot: number; user_id: string; team_name: string };
type Standing = {
  rank: number;
  user_id: string;
  team_name: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  points: number;
  fantasy_points: number;
};
type Draft = { status: "waiting" | "live" | "paused" | "complete" } | null;
type Settings = {
  league_name: string;
  joining_open: boolean;
  draft_pick_seconds: number;
  trades_enabled: boolean;
  lineup_lock_minutes: number;
  calendar_competition: string;
  player_pool: string;
};
type TransactionWindow = {
  gameweek: number;
  waiver_process_at: string;
  roster_lock_at: string;
  phase: string;
};
type ScheduleFixture = {
  gameweek: number;
  kickoff: string;
  status: string;
};
type LeagueSnapshot = {
  leagues: League[];
  activeId: string;
  managers: Manager[];
  standings?: Standing[];
  draft: Draft;
  settings: Settings | null;
  transactionWindow: TransactionWindow | null;
  scheduleFixture?: ScheduleFixture | null;
};

type GameFormat = "draft" | "pack" | "auction";
const LEAGUE_SNAPSHOT_KEY = "xi-fantasy-league-snapshot";

function leagueFormatLabel(format: GameFormat) {
  return format === "auction" ? "Auction" : format === "pack" ? "Pack" : "Snake draft";
}

const GAME_FORMATS: Array<{
  id: GameFormat;
  icon: string;
  title: string;
  kicker: string;
  description: string;
  details: string[];
}> = [
  {
    id: "draft",
    icon: "⇄",
    title: "Draft League",
    kicker: "Classic fantasy",
    description:
      "Managers take turns building exclusive squads in a live snake draft.",
    details: [
      "Only one manager can own each player",
      "Randomized order reverses every round",
      "Best for a competitive, traditional draft night",
    ],
  },
  {
    id: "pack",
    icon: "▣",
    title: "Pack League",
    kicker: "Collect and trade",
    description:
      "Open packs, build a card collection and trade in a shared league economy.",
    details: [
      "Different managers can own the same player",
      "Starter packs, pack tokens and a 50-card limit",
      "Includes trading and the league auction house",
    ],
  },
  {
    id: "auction",
    icon: "◉",
    title: "Auction League",
    kicker: "Live open bidding",
    description:
      "Every manager receives a $2B budget and can bid live for exclusive players.",
    details: [
      "Every manager can bid on every player",
      "Highest bid wins one exclusive copy",
      "Choose nominations or mystery reveals in settings",
    ],
  },
];

function withTimeout<T>(
  request: PromiseLike<T>,
  milliseconds = 12000,
): Promise<T> {
  return Promise.race([
    Promise.resolve(request),
    new Promise<T>((_, reject) =>
      window.setTimeout(
        () => reject(new Error("The request timed out. Please try again.")),
        milliseconds,
      ),
    ),
  ]);
}

export default function LeaguePage() {
  const [leagues, setLeagues] = useState<League[]>([]);
  const [activeId, setActiveId] = useState("");
  const [managers, setManagers] = useState<Manager[]>([]);
  const [standings, setStandings] = useState<Standing[]>([]);
  const [draft, setDraft] = useState<Draft>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [leagueView, setLeagueView] = useState<"data" | "settings" | "schedule" | "results">("data");
  const [transactionWindow, setTransactionWindow] =
    useState<TransactionWindow | null>(null);
  const [scheduleFixture, setScheduleFixture] =
    useState<ScheduleFixture | null>(null);
  const [showMembership, setShowMembership] = useState(false);
  const [tab, setTab] = useState<"create" | "join">("create");
  const [creationStep, setCreationStep] = useState<"format" | "settings">(
    "format",
  );
  const [gameFormat, setGameFormat] = useState<GameFormat>("draft");
  const [auctionStyle, setAuctionStyle] = useState<"nomination" | "mystery">(
    "nomination",
  );
  const [playerPool, setPlayerPool] = useState("All Top Five");
  const [calendarCompetition, setCalendarCompetition] =
    useState("Premier League");
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("");
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [packDeveloper, setPackDeveloper] = useState(false);
  const active =
    leagues.find((league) => league.league_id === activeId) ??
    leagues[0] ??
    null;
  const selectedFormat =
    GAME_FORMATS.find((format) => format.id === gameFormat) ?? GAME_FORMATS[0];

  function applySnapshot(snapshot: LeagueSnapshot) {
    setLeagues(snapshot.leagues);
    setActiveId(snapshot.activeId);
    setManagers(snapshot.managers);
    setStandings(snapshot.standings ?? []);
    setDraft(snapshot.draft);
    setSettings(snapshot.settings);
    setTransactionWindow(snapshot.transactionWindow);
    setScheduleFixture(snapshot.scheduleFixture ?? null);
  }

  async function loadDetails(id: string) {
    const [orderResult, standingsResult, draftResult, settingsResult, windowResult] =
      await Promise.all([
        supabase.rpc("draft_order", { p_league_id: id }),
        supabase.rpc("league_standings", { p_league_id: id }),
        supabase
          .from("drafts")
          .select("status")
          .eq("league_id", id)
          .maybeSingle(),
        supabase.rpc("league_settings", { p_league_id: id }),
        supabase.rpc("transaction_window", { p_league_id: id }),
      ]);
    const nextManagers = orderResult.error
      ? []
      : ((orderResult.data ?? []) as Manager[]);
    const nextStandings = standingsResult.error
      ? []
      : ((standingsResult.data ?? []) as Standing[]);
    const nextDraft = (draftResult.data as Draft) ?? null;
    const nextSettings = settingsResult.error
      ? null
      : (((settingsResult.data ?? [])[0] as Settings) ?? null);
    const nextWindow = windowResult.error
      ? null
      : (((windowResult.data ?? [])[0] as TransactionWindow) ?? null);
    let nextScheduleFixture: ScheduleFixture | null = null;
    if (nextSettings) {
      let fixtureQuery = supabase
        .from("league_headline_fixtures")
        .select("gameweek,kickoff,status")
        .eq("league_id", id)
        .eq("competition", nextSettings.calendar_competition)
        .order("kickoff", { ascending: true })
        .limit(1);
      fixtureQuery = nextWindow
        ? fixtureQuery.eq("gameweek", nextWindow.gameweek)
        : fixtureQuery.gt("kickoff", new Date().toISOString());
      const fixtureResult = await fixtureQuery.maybeSingle();
      nextScheduleFixture = fixtureResult.error
        ? null
        : ((fixtureResult.data as ScheduleFixture) ?? null);
    }
    if (orderResult.error) setMessage(orderResult.error.message);
    if (standingsResult.error) setMessage(standingsResult.error.message);
    if (settingsResult.error) setMessage(settingsResult.error.message);
    setManagers(nextManagers);
    setStandings(nextStandings);
    setDraft(nextDraft);
    setSettings(nextSettings);
    setTransactionWindow(nextWindow);
    setScheduleFixture(nextScheduleFixture);
    return {
      managers: nextManagers,
      standings: nextStandings,
      draft: nextDraft,
      settings: nextSettings,
      transactionWindow: nextWindow,
      scheduleFixture: nextScheduleFixture,
    };
  }

  async function load(preferred?: string) {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const cachedUserId = session?.user.id;
    if (cachedUserId) {
      try {
        const cached = window.sessionStorage.getItem(
          `${LEAGUE_SNAPSHOT_KEY}:${cachedUserId}`,
        );
        if (cached) {
          const snapshot = JSON.parse(cached) as LeagueSnapshot;
          const cachedActive = preferred
            ? snapshot.leagues.find((league) => league.league_id === preferred)
            : snapshot.leagues.find(
                (league) => league.league_id === snapshot.activeId,
              );
          if (cachedActive) {
            applySnapshot({ ...snapshot, activeId: cachedActive.league_id });
            setSignedIn(true);
            setInitialLoading(false);
          }
        }
      } catch {
        window.sessionStorage.removeItem(
          `${LEAGUE_SNAPSHOT_KEY}:${cachedUserId}`,
        );
      }
    }
    const {
      data: { user },
    } = await supabase.auth.getUser();
    setSignedIn(Boolean(user));
    setPackDeveloper(isDeveloperEmail(user?.email));
    if (!user) {
      setInitialLoading(false);
      return;
    }
    const { data, error } = await supabase.rpc("my_leagues");
    if (error) {
      setMessage(error.message);
      setInitialLoading(false);
      return;
    }
    const list = (data ?? []) as League[];
    const selected = resolveActiveLeague(list, preferred);
    const id = selected?.league_id ?? "";
    const sorted =
      id
        ? [...list].sort(
            (a, b) => Number(b.league_id === id) - Number(a.league_id === id),
          )
        : list;
    setLeagues(sorted);
    setActiveId(id);
    if (id) {
      const details = await loadDetails(id);
      const snapshot: LeagueSnapshot = {
        leagues: sorted,
        activeId: id,
        ...details,
      };
      window.sessionStorage.setItem(
        `${LEAGUE_SNAPSHOT_KEY}:${user.id}`,
        JSON.stringify(snapshot),
      );
    } else {
      setManagers([]);
      setStandings([]);
      setDraft(null);
      window.sessionStorage.removeItem(`${LEAGUE_SNAPSHOT_KEY}:${user.id}`);
    }
    setInitialLoading(false);
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search),
      inviteCode = params.get("invite"),
      requested = params.get("league") ?? undefined;
    if (inviteCode) {
      setCode(inviteCode.toUpperCase());
      setTab("join");
      setShowMembership(true);
    }
    void load(requested);
  }, []);

  useEffect(() => {
    if (!initialLoading && window.location.hash === "#standings") {
      window.requestAnimationFrame(() =>
        document.getElementById("standings")?.scrollIntoView({ behavior: "smooth" }),
      );
    }
  }, [initialLoading, standings.length]);

  function openMembership() {
    setTab("create");
    setCreationStep("format");
    setShowMembership(true);
    setMessage("");
    window.requestAnimationFrame(() =>
      window.scrollTo({ top: 0, behavior: "smooth" }),
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    const formElement = event.currentTarget;
    if (!signedIn) {
      setSignedIn(false);
      setMessage("Log in first so this league can be saved to your account.");
      return;
    }
    if (tab === "create" && gameFormat === "pack" && !packDeveloper) {
      setMessage("Pack Leagues are coming soon.");
      setCreationStep("format");
      return;
    }
    setBusy(true);
    const form = new FormData(formElement);
    const args =
      tab === "create"
        ? {
            p_name: String(form.get("league")),
            p_team_name: String(form.get("team")),
            p_size: Number(form.get("size")),
            p_draft_pick_seconds: Number(form.get("draft_pick_seconds") ?? 90),
            p_trades_enabled: form.get("trades_enabled") === "on",
            p_lineup_lock_minutes: Number(form.get("lineup_lock_minutes")),
            p_game_format: gameFormat,
            p_calendar_competition:
              playerPool === "All Top Five" ? calendarCompetition : playerPool,
            p_player_pool: playerPool,
            p_auction_style: gameFormat === "auction" ? auctionStyle : null,
          }
        : {
            p_invite_code: code.toUpperCase(),
            p_team_name: String(form.get("team")),
          };
    try {
      const { data, error } = await withTimeout(
        supabase.rpc(tab === "create" ? "create_league" : "join_league", args),
      );
      if (error) setMessage(error.message);
      else {
        const id = String(data ?? "");
        setActiveLeagueId(id);
        formElement.reset();
        setCode("");
        window.location.assign(
          `/?league=${encodeURIComponent(id)}&welcome=1`,
        );
        return;
      }
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "The request could not be completed.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function invite(league: League) {
    const url = `${window.location.origin}/login?invite=${league.invite_code}`;
    const share = {
      title: `Join ${league.league_name}`,
      text: `Join my ${league.league_name} fantasy soccer league with code ${league.invite_code}`,
      url,
    };
    if (navigator.share) {
      try {
        await navigator.share(share);
        return;
      } catch {}
    }
    await navigator.clipboard.writeText(url);
    setMessage(`Invite link copied for ${league.league_name}.`);
  }

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!active || !settings) return;
    setSettingsBusy(true);
    setMessage("");
    const form = new FormData(event.currentTarget);
    const args = {
      p_league_id: active.league_id,
      p_name: String(form.get("league_name")),
      p_joining_open: form.get("joining_open") === "on",
      p_draft_pick_seconds: Number(
        form.get("draft_pick_seconds") ?? settings.draft_pick_seconds,
      ),
      p_trades_enabled: form.get("trades_enabled") === "on",
      p_lineup_lock_minutes: Number(form.get("lineup_lock_minutes")),
    };
    const { error } = await supabase.rpc("update_league_settings", args);
    if (error) setMessage(error.message);
    else {
      setMessage("League settings saved.");
      await load(active.league_id);
    }
    setSettingsBusy(false);
  }

  async function deleteLeague() {
    if (!active || !active.is_commissioner) return;
    const deletedLeagueId = active.league_id;
    const confirmed = window.confirm(
      `Permanently delete “${active.league_name}”?\n\nThis removes every manager, roster, draft pick, pack, waiver, trade, score and matchup in this league. This cannot be undone.`,
    );
    if (!confirmed) return;
    setSettingsBusy(true);
    setMessage("");
    const { error } = await supabase.rpc("delete_league", {
      p_league_id: active.league_id,
      p_confirm_name: active.league_name,
    });
    if (error) setMessage(error.message);
    else {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      clearActiveLeagueId();
      if (user) {
        window.sessionStorage.removeItem(`${LEAGUE_SNAPSHOT_KEY}:${user.id}`);
      }

      const { data: remainingData, error: remainingError } =
        await supabase.rpc("my_leagues");
      if (remainingError) {
        setMessage(
          `League deleted, but your remaining leagues could not be refreshed: ${remainingError.message}`,
        );
        setActiveId("");
        await load();
      } else {
        const remaining = ((remainingData ?? []) as League[]).filter(
          (league) => league.league_id !== deletedLeagueId,
        );
        const nextLeague = remaining[0];
        if (nextLeague) {
          setActiveLeagueId(nextLeague.league_id);
          window.location.assign(
            `/?league=${encodeURIComponent(nextLeague.league_id)}`,
          );
          return;
        }

        setLeagues([]);
        setActiveId("");
        setManagers([]);
        setStandings([]);
        setDraft(null);
        setSettings(null);
        setTransactionWindow(null);
        setScheduleFixture(null);
        setLeagueView("data");
        setTab("create");
        setCreationStep("format");
        setShowMembership(true);
        window.history.replaceState({}, "", "/league");
        setMessage(
          "League permanently deleted. Create or join your next league.",
        );
      }
    }
    setSettingsBusy(false);
  }

  const joiningLocked = Boolean(draft) || settings?.joining_open === false;
  const standingsLeader = standings[0] ?? null;
  const fantasyLeader = standings.reduce<Standing | null>(
    (best, row) =>
      !best || Number(row.fantasy_points) > Number(best.fantasy_points)
        ? row
        : best,
    null,
  );
  const leagueFantasyPoints = standings.reduce(
    (total, row) => total + Number(row.fantasy_points),
    0,
  );
  const averageFantasyPoints = standings.length
    ? Math.floor(leagueFantasyPoints / standings.length)
    : 0;
  return (
    <PageShell
      eyebrow="PRIVATE COMPETITION"
      title={
        initialLoading
          ? "League"
          : active && !showMembership
            ? active.league_name
            : "Your leagues"
      }
    >
      {initialLoading ? null : signedIn === false ? (
        <section className="panel empty-state">
          <strong>Log in to create or join a league.</strong>
          <p>
            Your leagues and commissioner settings are tied to your account.
          </p>
          <Link
            className="primary-button full-button"
            href="/login?next=/league"
          >
            Log in to continue
          </Link>
        </section>
      ) : active && !showMembership ? (
        <>
          <section className="panel league-identity">
            <div className="section-row">
              <div>
                <p className="eyebrow">
                  {active.is_commissioner ? "COMMISSIONER" : "LEAGUE MEMBER"}
                </p>
                <h2>{active.team_name}</h2>
              </div>
              <span
                className={`league-state ${joiningLocked ? "locked" : "open"}`}
              >
                {joiningLocked ? "JOINING LOCKED" : "JOINING OPEN"}
              </span>
            </div>
            <div className="league-code">
              <span>
                <small>INVITE CODE</small>
                <code>{active.invite_code}</code>
              </span>
              <button onClick={() => void invite(active)}>＋ Invite</button>
            </div>
            <p>
              {active.manager_count}/{active.league_size} managers · {leagueFormatLabel(active.game_format)}{" "}
              {draft?.status ?? "not started"}
            </p>
          </section>
          <section
            className="segmented league-view-tabs"
            aria-label="League sections"
          >
            <button
              className={leagueView === "data" ? "active" : ""}
              onClick={() => setLeagueView("data")}
            >
              Table
            </button>
            <button className={leagueView==="schedule"?"active":""} onClick={()=>setLeagueView("schedule")}>Schedule</button>
            <Link href={`/trades?league=${active.league_id}`}>Trades</Link>
            <button className={leagueView==="results"?"active":""} onClick={()=>setLeagueView("results")}>Results</button>
            <button
              className={leagueView === "settings" ? "active" : ""}
              onClick={() => setLeagueView("settings")}
            >
              Settings
            </button>
          </section>
          {leagueView==="schedule"||leagueView==="results"?
            <LeagueRounds key={active.league_id} leagueId={active.league_id} week={transactionWindow?.gameweek} managers={managers} activity={leagueView==="results"}/> : leagueView === "data" ? (
            <>
              <section className="panel league-stats-card">
                <div className="section-row">
                  <div>
                    <p className="eyebrow">SEASON SNAPSHOT</p>
                    <h2>League stats</h2>
                  </div>
                  <span className="muted-chip">LIVE</span>
                </div>
                <div className="league-stats-grid">
                  <span>
                    <small>TABLE LEADER</small>
                    <strong>{standingsLeader?.team_name ?? "—"}</strong>
                    <em>{standingsLeader ? `${standingsLeader.points} pts` : "No results"}</em>
                  </span>
                  <span>
                    <small>TOP FANTASY SCORE</small>
                    <strong>{fantasyLeader?.team_name ?? "—"}</strong>
                    <em>{fantasyLeader ? `${Number(fantasyLeader.fantasy_points)} FP` : "No scores"}</em>
                  </span>
                  <span>
                    <small>LEAGUE FANTASY POINTS</small>
                    <strong>{leagueFantasyPoints}</strong>
                    <em>Total FP</em>
                  </span>
                  <span>
                    <small>AVERAGE PER TEAM</small>
                    <strong>{averageFantasyPoints}</strong>
                    <em>Fantasy points</em>
                  </span>
                </div>
              </section>
              <section className="panel standings-result" id="standings">
                <div className="section-row">
                  <div>
                    <p className="eyebrow">LEAGUE TABLE</p>
                    <h2>Full standings</h2>
                  </div>
                  <span className="muted-chip">{standings.length} TEAMS</span>
                </div>
                <div className="standings-head"><span>#</span><span>Team</span><span>P</span><span>W-D-L</span><span>Pts</span><span>FP</span></div>
                {standings.map((row) => <div className="standing-row" key={row.user_id}><span>{row.rank}</span><strong><TeamSymbol league={active.league_id} members={managers} id={row.user_id} size={20}/>{row.team_name}</strong><span>{row.played}</span><span>{row.wins}-{row.draws}-{row.losses}</span><b>{row.points}</b><span>{Number(row.fantasy_points)}</span></div>)}
                {!standings.length ? <p className="empty-state">Standings begin after the first completed matchup.</p> : null}
              </section>
            </>
          ) : (
            <>
              <section className="panel league-overview">
                <div className="section-row">
                  <div>
                    <p className="eyebrow">COMPETITION STATUS</p>
                    <h2>{leagueFormatLabel(active.game_format)}</h2>
                  </div>
                  {active.game_format === "pack" ? (
                    <Link className="league-primary-link" href={`/packs?league=${active.league_id}`}>Open pack club →</Link>
                  ) : active.game_format === "auction" && draft?.status !== "complete" ? (
                    <Link className="league-primary-link" href={`/auction?league=${active.league_id}`}>Open auction room →</Link>
                  ) : draft?.status !== "complete" ? (
                    <Link className="league-primary-link" href={`/draft?league=${active.league_id}`}>Open draft room →</Link>
                  ) : null}
                </div>
                <div className="league-data-grid">
                  <span><small>MANAGERS</small><strong>{active.manager_count}/{active.league_size}</strong></span>
                  <span><small>FORMAT</small><strong>{active.game_format === "pack" ? "Duplicates" : active.game_format === "auction" ? "$2B Auction" : "Snake Draft"}</strong></span>
                  <span><small>STATUS</small><strong>{draft?.status ?? "Waiting"}</strong></span>
                </div>
              </section>
              {settings ? (
                <section className="panel league-member-note">
                  <p className="eyebrow">PLAYER POOL · SEASON LOCKED</p>
                  <h2>{settings.player_pool}</h2>
                  <p>{settings.player_pool === "All Top Five" ? `${settings.calendar_competition} defines this league’s scoring windows and bye weeks. Players from all five supported leagues are eligible.` : `Only ${settings.player_pool} players are eligible. Its official matchweeks automatically define the fantasy calendar.`}</p>
                </section>
              ) : null}
              {transactionWindow && active.game_format !== "pack" ? (
                <section className="panel league-overview">
                  <div className="section-row"><div><p className="eyebrow">CURRENT TRANSACTION WINDOW</p><h2>Gameweek {transactionWindow.gameweek}</h2></div><span className="muted-chip">{transactionWindow.phase.replace("_", " ")}</span></div>
                  <p className="league-data-copy">Rosters lock {new Date(transactionWindow.roster_lock_at).toLocaleString()}.</p>
                </section>
              ) : null}
              <section className="panel league-manager-list">
                <div className="section-row"><div><p className="eyebrow">LEAGUE MEMBERS</p><h2>Managers</h2></div><span className="muted-chip">{managers.length}</span></div>
                {managers.map((manager) => <article key={manager.user_id}><span>{manager.draft_slot}</span><strong>{manager.team_name}</strong>{manager.draft_slot === 1 ? <small>COMMISH</small> : null}</article>)}
              </section>
              {!active.is_commissioner ? (
                <section className="panel league-settings-notice">
                  <p className="eyebrow">READ ONLY</p>
                  <h2>League settings</h2>
                  <p>
                    League settings are managed by the commissioner. Everyone
                    can view the rules below.
                  </p>
                </section>
              ) : null}
              {active.is_commissioner && settings ? (
                <>
                  <form
                    className="panel commissioner-settings settings-form"
                    onSubmit={saveSettings}
                  >
                    <div className="section-row">
                      <div>
                        <p className="eyebrow">LEAGUE RULES</p>
                        <h2>Commissioner settings</h2>
                      </div>
                      <span className="muted-chip">C</span>
                    </div>
                    <label className="settings-field">
                      <span>
                        <strong>League name</strong>
                        <small>Shown throughout the competition.</small>
                      </span>
                      <input
                        name="league_name"
                        defaultValue={settings.league_name}
                        minLength={2}
                        maxLength={60}
                        required
                      />
                    </label>
                    {active.game_format === "auction" ? (
                      <div className="settings-readonly">
                        <span>
                          <strong>Auction bid clock</strong>
                          <small>
                            Every new player opens for live league-wide bids.
                          </small>
                        </span>
                        <b>20 sec</b>
                        <input
                          type="hidden"
                          name="draft_pick_seconds"
                          value={settings.draft_pick_seconds}
                        />
                      </div>
                    ) : (
                      <label className="settings-field">
                        <span>
                          <strong>Draft clock</strong>
                          <small>Time allowed for each selection.</small>
                        </span>
                        <select
                          name="draft_pick_seconds"
                          defaultValue={settings.draft_pick_seconds}
                          disabled={Boolean(draft)}
                        >
                          <option value="30">30 seconds</option>
                          <option value="60">60 seconds</option>
                          <option value="90">90 seconds</option>
                          <option value="120">2 minutes</option>
                        </select>
                      </label>
                    )}
                    <label className="settings-toggle">
                      <span>
                        <strong>Allow new managers</strong>
                        <small>
                          {draft
                            ? "Automatically locked because the draft started."
                            : "Turn off to close invitations early."}
                        </small>
                      </span>
                      <input
                        type="checkbox"
                        name="joining_open"
                        defaultChecked={settings.joining_open && !draft}
                        disabled={Boolean(draft)}
                      />
                      <i />
                    </label>
                    <label className="settings-toggle">
                      <span>
                        <strong>Enable trades</strong>
                        <small>
                          Managers exchange players directly. There is no
                          commissioner veto.
                        </small>
                      </span>
                      <input
                        type="checkbox"
                        name="trades_enabled"
                        defaultChecked={settings.trades_enabled}
                      />
                      <i />
                    </label>
                    <label className="settings-field">
                      <span>
                        <strong>Lineup lock</strong>
                        <small>
                          Locks the entire lineup once, before the first match
                          of each gameweek in this league’s Fantasy Calendar.
                        </small>
                      </span>
                      <select
                        name="lineup_lock_minutes"
                        defaultValue={settings.lineup_lock_minutes}
                      >
                        <option value="0">At the first match kickoff</option>
                        <option value="15">15 min before the first match</option>
                        <option value="30">30 min before the first match</option>
                        <option value="60">60 min before the first match</option>
                      </select>
                    </label>
                    <div className="settings-readonly">
                      <span>
                        <strong>Captain</strong>
                        <small>
                          Captain earns +50% fantasy points.
                        </small>
                      </span>
                      <b>WEEKLY PICK</b>
                    </div>
                    <button
                      className="primary-button full-button"
                      disabled={settingsBusy}
                    >
                      {settingsBusy ? "Saving…" : "Save settings"}
                    </button>
                  </form>
                </>
              ) : settings ? (
                <section className="panel settings-readonly-list">
                  <div className="section-row">
                    <div>
                      <p className="eyebrow">LEAGUE RULES</p>
                      <h2>Current settings</h2>
                    </div>
                    <span className="muted-chip">VIEW</span>
                  </div>
                  <div>
                    <span>
                      <strong>League name</strong>
                      <small>Shown throughout the competition.</small>
                    </span>
                    <b>{settings.league_name}</b>
                  </div>
                  <div>
                    <span>
                      <strong>
                        {active.game_format === "auction"
                          ? "Auction bid clock"
                          : "Draft clock"}
                      </strong>
                      <small>
                        {active.game_format === "auction"
                          ? "Live bidding time for each player."
                          : "Time allowed for each selection."}
                      </small>
                    </span>
                    <b>
                      {active.game_format === "auction"
                        ? "20 sec"
                        : `${settings.draft_pick_seconds} sec`}
                    </b>
                  </div>
                  {active.game_format === "auction" ? (
                    <div>
                      <span>
                        <strong>Auction style</strong>
                        <small>Locked when the league was created.</small>
                      </span>
                      <b>
                        {active.auction_style === "mystery"
                          ? "Mystery Reveal"
                          : "Manager Nomination"}
                      </b>
                    </div>
                  ) : null}
                  <div>
                    <span>
                      <strong>New managers</strong>
                      <small>
                        Invitations close automatically after the draft starts.
                      </small>
                    </span>
                    <b>{joiningLocked ? "Closed" : "Open"}</b>
                  </div>
                  <div>
                    <span>
                      <strong>Trades</strong>
                      <small>Player-to-player with no commissioner veto.</small>
                    </span>
                    <b>{settings.trades_enabled ? "Enabled" : "Disabled"}</b>
                  </div>
                  <div>
                    <span>
                      <strong>Lineup lock</strong>
                      <small>
                        The full lineup locks before the first match of the
                        gameweek.
                      </small>
                    </span>
                    <b>
                      {settings.lineup_lock_minutes
                        ? `${settings.lineup_lock_minutes} min before first match`
                        : "At first match kickoff"}
                    </b>
                  </div>
                  <div>
                    <span>
                      <strong>Captain</strong>
                      <small>Captain earns +50% fantasy points.</small>
                    </span>
                    <b>Settles automatically</b>
                  </div>
                </section>
              ) : null}
              {settings && scheduleFixture ? (
                <section className="panel league-overview">
                  <div className="section-row">
                    <div>
                      <p className="eyebrow">FANTASY CALENDAR</p>
                      <h2>
                        {transactionWindow ? "Current" : "Upcoming"} gameweek{" "}
                        {scheduleFixture.gameweek}
                      </h2>
                    </div>
                    <span className="muted-chip">
                      {transactionWindow
                        ? transactionWindow.phase.replace("_", " ")
                        : "AUTO"}
                    </span>
                  </div>
                  <div className="settings-readonly-list">
                    <div>
                      <span>
                        <strong>Calendar</strong>
                        <small>Chosen when this league was created.</small>
                      </span>
                      <b>{settings.calendar_competition}</b>
                    </div>
                    <div>
                      <span>
                        <strong>First match</strong>
                        <small>
                          {transactionWindow
                            ? "This gameweek is scheduled automatically."
                            : active.game_format === "pack"
                              ? "Activates automatically when the league is ready."
                              : `Activates automatically after the ${active.game_format === "auction" ? "auction" : "draft"} is complete.`}
                        </small>
                      </span>
                      <b>
                        {new Date(scheduleFixture.kickoff).toLocaleString([], {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </b>
                    </div>
                  </div>
                </section>
              ) : settings ? (
                <section className="panel league-overview">
                  <p className="eyebrow">FANTASY CALENDAR</p>
                  <h2>Schedule pending</h2>
                  <p className="league-data-copy">
                    The next {settings.calendar_competition} gameweek will
                    appear here automatically.
                  </p>
                </section>
              ) : null}
              {active.is_commissioner ? (
                <section className="panel">
                  <p className="eyebrow">DANGER ZONE</p>
                  <h2>Delete this league</h2>
                  <p className="league-member-note">
                    Permanently removes the league and all of its test activity
                    for every manager.
                  </p>
                  <button
                    type="button"
                    className="sign-out-button"
                    disabled={settingsBusy}
                    onClick={() => void deleteLeague()}
                  >
                    {settingsBusy ? "Deleting…" : "Delete league"}
                  </button>
                </section>
              ) : null}
            </>
          )}
          <button
            className="secondary-button full-button league-secondary-action"
            onClick={openMembership}
          >
            Create or join another league
          </button>
          {message ? <p className="form-message">{message}</p> : null}
        </>
      ) : (
        <>
          {leagues.length ? (
            <button
              className="text-button league-back"
              onClick={() => {
                setShowMembership(false);
                setMessage("");
              }}
            >
              ← Back to league controls
            </button>
          ) : null}
          <section className="segmented">
            <button
              className={tab === "create" ? "active" : ""}
              onClick={() => {
                setTab("create");
                setCreationStep("format");
                setMessage("");
              }}
            >
              Create
            </button>
            <button
              className={tab === "join" ? "active" : ""}
              onClick={() => {
                setTab("join");
                setMessage("");
              }}
            >
              Join
            </button>
          </section>
          {tab === "create" && creationStep === "format" ? (
            <section
              className="league-format-step"
              aria-labelledby="format-title"
            >
              <div className="league-format-heading">
                <p className="eyebrow">CHOOSE YOUR GAME</p>
                <h2 id="format-title">Three ways to build a champion</h2>
                <p>
                  Pick a format to see how it works. You will choose the league
                  rules on the next screen.
                </p>
              </div>
              <div className="league-format-gallery">
                {GAME_FORMATS.map((format) => (
                  <button
                    key={format.id}
                    type="button"
                    className={`league-format-poster league-format-${format.id}${
                      gameFormat === format.id ? " active" : ""
                    }`}
                    aria-pressed={gameFormat === format.id}
                    disabled={format.id === "pack" && !packDeveloper}
                    onClick={() => setGameFormat(format.id)}
                  >
                    <span className="league-format-icon" aria-hidden="true">
                      {format.icon}
                    </span>
                    <small>{format.kicker}</small>
                    <strong>{format.title}</strong>
                    <span>{format.id === "pack" && !packDeveloper ? "Coming soon" : format.description}</span>
                  </button>
                ))}
              </div>
              <div className="league-format-explainer">
                <p className="eyebrow">{selectedFormat.title.toUpperCase()}</p>
                <h3>{selectedFormat.description}</h3>
                <div>
                  {selectedFormat.details.map((detail) => (
                    <span key={detail}>✓ {detail}</span>
                  ))}
                </div>
              </div>
              <button
                type="button"
                className="primary-button"
                onClick={() => {
                  setCreationStep("settings");
                  window.requestAnimationFrame(() =>
                    window.scrollTo({ top: 0, behavior: "smooth" }),
                  );
                }}
              >
                Continue with {selectedFormat.title}
              </button>
            </section>
          ) : null}
          {tab === "create" && creationStep === "settings" ? (
            <section className="panel form-card">
              <button
                type="button"
                className="text-button creation-format-back"
                onClick={() => {
                  setCreationStep("format");
                  window.requestAnimationFrame(() =>
                    window.scrollTo({ top: 0, behavior: "smooth" }),
                  );
                }}
              >
                ← Change game type
              </button>
              <p className="creation-selected-format">
                <span>{selectedFormat.icon}</span>
                <strong>{selectedFormat.title} settings</strong>
              </p>
              <div className="form-section-title">
                <p className="eyebrow">PLAYER POOL</p>
                <strong>Choose who can be owned in this league</strong>
              </div>
              <label>
                Eligible players
                <select
                  value={playerPool}
                  onChange={(event) => {
                    const value = event.target.value;
                    setPlayerPool(value);
                    if (value !== "All Top Five") setCalendarCompetition(value);
                  }}
                >
                  <option>All Top Five</option>
                  <option>Premier League</option>
                  <option>La Liga</option>
                  <option>Serie A</option>
                  <option>Bundesliga</option>
                  <option>Ligue 1</option>
                </select>
              </label>
              <p>
                All Top Five is the signature cross-league experience. Choosing
                one competition limits the draft, packs, waivers and trades to
                players from that league.
              </p>
              <div className="form-section-title">
                <p className="eyebrow">FANTASY CALENDAR</p>
                <strong>Choose the competition your season follows</strong>
              </div>
              <label>
                Schedule league
                <select
                  value={
                    playerPool === "All Top Five"
                      ? calendarCompetition
                      : playerPool
                  }
                  disabled={playerPool !== "All Top Five"}
                  onChange={(event) =>
                    setCalendarCompetition(event.target.value)
                  }
                >
                  <option>Premier League</option>
                  <option>La Liga</option>
                  <option>Serie A</option>
                  <option>Bundesliga</option>
                  <option>Ligue 1</option>
                </select>
              </label>
              <div className="creation-rule-summary">
                <strong>How your fantasy calendar works</strong>
                <span>
                  {playerPool === "All Top Five"
                    ? `${calendarCompetition} matchweeks become this fantasy league’s official matchweeks.`
                    : `${playerPool} matchweeks automatically become this fantasy league’s official matchweeks.`}
                </span>
                <span>
                  Your weekly score is the total earned by your locked Starting
                  XI during that official matchweek’s fixtures.
                </span>
                <span>
                  {playerPool === "All Top Five"
                    ? `Players from the other supported leagues count only when their fixtures fall inside the ${calendarCompetition} matchweek window.`
                    : `Only ${playerPool} players are eligible and score.`}
                </span>
                <span>
                  If the selected competition has no matchweek, every manager
                  has a bye and no matchup is calculated.
                </span>
              </div>
              <p className="form-message">
                <strong>Season lock:</strong> the player pool and fantasy
                calendar cannot be changed after the league is created.
              </p>
            </section>
          ) : null}
          {tab === "join" || creationStep === "settings" ? (
            <form
              className="panel form-card create-league-form"
              onSubmit={submit}
            >
              {tab === "create" ? (
                <>
                <div className="form-section-title">
                  <p className="eyebrow">IDENTITY</p>
                  <strong>Name your competition</strong>
                </div>
                <label>
                  League name
                  <input
                    name="league"
                    placeholder="Central Valley Champions"
                    minLength={2}
                    required
                  />
                </label>
                <label>
                  Your team name
                  <input
                    name="team"
                    placeholder="Barrio XI"
                    minLength={2}
                    required
                  />
                </label>
                <label>
                  League capacity
                  <select name="size" defaultValue="10">
                    <option value="8">8 managers</option>
                    <option value="10">10 managers</option>
                    <option value="12">12 managers</option>
                  </select>
                </label>
                {gameFormat === "auction" ? (
                  <>
                    <div className="form-section-title">
                      <p className="eyebrow">AUCTION STYLE</p>
                      <strong>Choose how players enter the room</strong>
                    </div>
                    <div className="format-choice auction-style-choice">
                      <button
                        type="button"
                        className={
                          auctionStyle === "nomination" ? "active" : ""
                        }
                        aria-pressed={auctionStyle === "nomination"}
                        onClick={() => setAuctionStyle("nomination")}
                      >
                        <span>◎</span>
                        <strong>Manager Nomination</strong>
                        <small>
                          Random order · managers choose each player
                        </small>
                      </button>
                      <button
                        type="button"
                        className={auctionStyle === "mystery" ? "active" : ""}
                        aria-pressed={auctionStyle === "mystery"}
                        onClick={() => setAuctionStyle("mystery")}
                      >
                        <span>?</span>
                        <strong>Mystery Reveal</strong>
                        <small>The app randomly reveals each player</small>
                      </button>
                    </div>
                  </>
                ) : null}
                <div className="form-section-title">
                  <p className="eyebrow">RULES</p>
                  <strong>Set up your league</strong>
                </div>
                {gameFormat === "draft" ? (
                  <label>
                    Draft clock
                    <select name="draft_pick_seconds" defaultValue="90">
                      <option value="30">30 seconds per pick</option>
                      <option value="60">60 seconds per pick</option>
                      <option value="90">90 seconds per pick</option>
                      <option value="120">2 minutes per pick</option>
                    </select>
                  </label>
                ) : (
                  <input type="hidden" name="draft_pick_seconds" value="90" />
                )}
                <label>
                  Lineup lock
                  <select name="lineup_lock_minutes" defaultValue="0">
                    <option value="0">At the first match kickoff</option>
                    <option value="15">15 minutes before the first match</option>
                    <option value="30">30 minutes before the first match</option>
                    <option value="60">60 minutes before the first match</option>
                  </select>
                </label>
                <label className="creation-toggle">
                  <span>
                    <strong>Allow trades</strong>
                    <small>
                      Managers can exchange equal numbers of players.
                    </small>
                  </span>
                  <input name="trades_enabled" type="checkbox" defaultChecked />
                </label>
                <div className="creation-rule-summary">
                  <strong>
                    {gameFormat === "draft"
                      ? "Draft League beta rules"
                      : gameFormat === "pack"
                        ? "Pack League beta rules"
                        : "Auction League beta rules"}
                  </strong>
                  {gameFormat === "draft" ? (
                    <span>3 managers minimum to draft</span>
                  ) : gameFormat === "pack" ? (
                    <>
                      <span>
                        22-card starter bundle · 50-card collection limit
                      </span>
                      <span>
                        Duplicates, pack tokens and league auction house
                      </span>
                    </>
                  ) : (
                    <>
                      <span>$2B per manager · $1M bid increments</span>
                      <span>Exclusive players · live open bidding</span>
                      <span>
                        {auctionStyle === "nomination"
                          ? "Random nomination order"
                          : "Random Mystery Reveal players"}
                      </span>
                    </>
                  )}
                  <span>18-player squads · 11 starters · 7 bench</span>
                  <span>Captain earns +50% fantasy points</span>
                  <span>Season-long standings · No playoffs</span>
                </div>
                </>
              ) : (
                <>
                <label>
                  Invite code
                  <input
                    name="code"
                    value={code}
                    onChange={(event) =>
                      setCode(event.target.value.toUpperCase())
                    }
                    placeholder="XI-A1B2C3"
                    required
                  />
                </label>
                <label>
                  Your team name
                  <input
                    name="team"
                    placeholder="Barrio XI"
                    minLength={2}
                    required
                  />
                </label>
                </>
              )}
              <button className="primary-button" disabled={busy}>
                {busy
                  ? "Saving…"
                  : tab === "create"
                    ? `Create ${gameFormat === "draft" ? "Draft" : gameFormat === "pack" ? "Pack" : "Auction"} League`
                    : "Join league"}
              </button>
              {message ? <p className="form-message">{message}</p> : null}
            </form>
          ) : null}
        </>
      )}
    </PageShell>
  );
}
