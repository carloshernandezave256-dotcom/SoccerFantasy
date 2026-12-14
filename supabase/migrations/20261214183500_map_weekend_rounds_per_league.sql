-- Opt-in calendar mapping. A fantasy week number and the provider round
-- number are independent. Never reinterpret old fixtures or enroll a league
-- by applying the schema; the recovery transaction supplies reviewed rows.
create table private.league_weekend_calendar(
  league_id uuid not null references public.leagues(id) on delete cascade,
  gameweek smallint not null check(gameweek between 1 and 50),
  official_round smallint not null check(official_round > 0),
  weekend_start timestamptz not null,
  first_kickoff timestamptz not null,
  primary key(league_id,gameweek),
  unique(league_id,official_round),
  unique(league_id,weekend_start),
  check(extract(isodow from weekend_start at time zone 'UTC') = 5),
  check((weekend_start at time zone 'UTC')::time = time '00:00'),
  check(first_kickoff >= weekend_start and first_kickoff < weekend_start + interval '4 days')
);
alter table private.league_weekend_calendar enable row level security;
revoke all on private.league_weekend_calendar from public,anon,authenticated,service_role;

-- A skipped week is not a final score. Keep prior raw data for auditing
-- but exclude it from player-facing reads and all settlement entry points.
create table private.skipped_fantasy_gameweeks(
  league_id uuid not null references public.leagues(id) on delete cascade,
  gameweek smallint not null check(gameweek between 1 and 50),
  reason text not null check(btrim(reason) <> ''),
  created_at timestamptz not null default now(),
  primary key(league_id,gameweek)
);
alter table private.skipped_fantasy_gameweeks enable row level security;
revoke all on private.skipped_fantasy_gameweeks from public,anon,authenticated,service_role;

create function private.fantasy_week_is_skipped(p_league_id uuid,p_gameweek integer)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1
    from private.skipped_fantasy_gameweeks s
    where s.league_id=p_league_id and s.gameweek=p_gameweek)
    and not exists(select 1 from public.finalized_gameweek_locks f
      where f.league_id=p_league_id and f.gameweek=p_gameweek)
$$;
revoke all on function private.fantasy_week_is_skipped(uuid,integer) from public,anon,authenticated,service_role;
grant execute on function private.fantasy_week_is_skipped(uuid,integer) to authenticated;

create policy "Hide skipped league matchups" on public.league_matchups
  as restrictive for select to authenticated
  using (not private.fantasy_week_is_skipped(league_id,gameweek));
create policy "Hide skipped player scores" on public.league_player_scores
  as restrictive for select to authenticated
  using (not private.fantasy_week_is_skipped(league_id,gameweek));

CREATE OR REPLACE FUNCTION private.refresh_league_calendar(p_league_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_league public.leagues%rowtype;
  v_current public.league_transaction_windows%rowtype;
  v_gameweek integer;
  v_first_kickoff timestamptz;
  v_roster_lock timestamptz;
  v_waiver_process timestamptz;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_league_id::text,0));
  select * into v_league
  from public.leagues
  where id = p_league_id;

  if not found then return null; end if;

  -- Exclusive-player leagues begin only after team acquisition is complete.
  if v_league.game_format in ('draft', 'auction')
    and not exists (
      select 1 from public.drafts
      where league_id = p_league_id and status = 'complete'
    )
  then
    return null;
  end if;

  -- Pack leagues need an opponent before their first scoring week begins.
  if v_league.game_format = 'pack'
    and (select count(*) from public.league_members where league_id = p_league_id) < 2
  then
    return null;
  end if;

  select * into v_current
  from public.league_transaction_windows
  where league_id = p_league_id
  order by gameweek desc
  limit 1;

  if found then
    if v_current.roster_lock_at > now() and not private.fantasy_week_is_skipped(p_league_id,v_current.gameweek) then
      return v_current.gameweek;
    end if;

    -- Use the same complete fantasy fixture set as scoring, not only its calendar competition.
    if not private.fantasy_week_is_skipped(p_league_id,v_current.gameweek)
      and (not exists(select 1 from public.finalized_gameweek_locks where league_id=p_league_id and gameweek=v_current.gameweek)
      or not exists(select 1 from public.lineup_gameweek_players
        where league_id=p_league_id and gameweek=v_current.gameweek))
    then
      return v_current.gameweek;
    end if;
  end if;

  -- An opted-in league uses explicitly reviewed weekend dates/rounds.
  -- Never fall back to provider numbering when the mapping runs out.
  if exists (select 1 from private.league_weekend_calendar where league_id = p_league_id) then
    select c.gameweek, c.first_kickoff into v_gameweek, v_first_kickoff
    from private.league_weekend_calendar c
    where c.league_id = p_league_id
      and (v_current.id is null or c.gameweek > v_current.gameweek)
      and (v_current.id is not null or c.first_kickoff > now())
      and not private.fantasy_week_is_skipped(p_league_id,c.gameweek)
    order by c.gameweek
    limit 1;
  elsif v_current.id is not null and private.fantasy_week_is_skipped(p_league_id,v_current.gameweek) then
    return v_current.gameweek; -- no verified replacement calendar yet
  else
    select fixture.gameweek, min(fixture.kickoff)
    into v_gameweek, v_first_kickoff
    from public.league_headline_fixtures fixture
    where fixture.league_id = p_league_id
      and fixture.competition = v_league.calendar_competition
      and (v_current.id is null or fixture.gameweek > v_current.gameweek)
    group by fixture.gameweek
    having v_current.id is not null or min(fixture.kickoff) > now()
    order by min(fixture.kickoff)
    limit 1;

  end if;

  if v_gameweek is null then return null; end if;

  v_roster_lock := v_first_kickoff - make_interval(mins => v_league.lineup_lock_minutes);
  v_waiver_process := (
    date_trunc('week', v_first_kickoff at time zone 'America/Los_Angeles')::date
    + 3 + time '00:00'
  ) at time zone 'America/Los_Angeles';

  if v_waiver_process >= v_roster_lock then
    v_waiver_process := v_roster_lock - interval '1 second';
  end if;

  insert into public.league_transaction_windows (
    league_id, gameweek, waiver_process_at, roster_lock_at
  ) values (
    p_league_id, v_gameweek, v_waiver_process, v_roster_lock
  )
  on conflict (league_id, gameweek) do update
  set waiver_process_at = excluded.waiver_process_at,
      roster_lock_at = excluded.roster_lock_at,
      updated_at = now()
  where public.league_transaction_windows.processed_at is null;

  return v_gameweek;
end
$function$;


create or replace function private.freeze_gameweek_fixtures(p_league_id uuid,p_gameweek smallint)
returns void language plpgsql security definer set search_path='' as $$
declare v_lock timestamptz;v_start timestamptz;v_count integer;v_provider_round smallint;v_friday timestamptz;v_expected_first timestamptz;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_league_id::text||':'||p_gameweek::text,0));
  if private.fantasy_week_is_skipped(p_league_id,p_gameweek)
    or exists(select 1 from public.finalized_gameweek_locks where league_id=p_league_id and gameweek=p_gameweek)
    or exists(select 1 from private.gameweek_fixture_sets where league_id=p_league_id and gameweek=p_gameweek) then return;end if;
  select roster_lock_at into v_lock from public.league_transaction_windows where league_id=p_league_id and gameweek=p_gameweek;
  if v_lock is null or now()<v_lock then return;end if;
  -- Missing an entire competition's schedule must not look like an idle week.
  if exists(
    select 1 from public.leagues l cross join lateral unnest(
      case when l.player_pool='All Top Five' then array['Premier League','La Liga','Serie A','Bundesliga','Ligue 1']
      else array[l.player_pool,l.calendar_competition] end
    ) as required(competition_name)
    where l.id=p_league_id and not exists(select 1 from public.league_headline_fixtures f
      where f.league_id=p_league_id and f.competition=required.competition_name)
  ) then return;end if;
  select c.official_round,c.weekend_start,c.first_kickoff into v_provider_round,v_friday,v_expected_first
    from private.league_weekend_calendar c
    where c.league_id=p_league_id and c.gameweek=p_gameweek;
  if v_friday is not null then
    v_start:=v_friday;
    -- Do not snapshot a mapped week unless its calendar round exists in the
    -- correct Friday–Monday window. A wrong or stale map is a blocker.
    if not exists(select 1 from public.leagues l join public.league_headline_fixtures f
       on f.league_id=l.id and f.competition=l.calendar_competition
       where l.id=p_league_id and f.gameweek=v_provider_round
       and f.kickoff>=v_start and f.kickoff<v_start+interval '4 days') then return;end if;
  else
    v_provider_round:=p_gameweek;
    v_start:=date_trunc('day',v_lock at time zone 'UTC') at time zone 'UTC';
    if extract(dow from v_start at time zone 'UTC')=6 then v_start:=v_start-interval '1 day';
    elsif extract(dow from v_start at time zone 'UTC')=0 then v_start:=v_start-interval '2 days';end if;
  end if;
  insert into private.gameweek_fixture_sets values(p_league_id,p_gameweek,v_start,v_start+interval '7 days');
  with weekend_clusters as (
    select f.competition,f.gameweek,
      (date_trunc('week',(f.kickoff at time zone 'UTC')+interval '3 days')-interval '3 days') at time zone 'UTC' as friday,
      count(*) as matches
    from public.league_headline_fixtures f
    where v_friday is not null and f.league_id=p_league_id
      and extract(isodow from f.kickoff at time zone 'UTC') in (1,5,6,7)
    group by 1,2,3
  ), rounds as (
    select f.competition,f.gameweek,min(f.kickoff) as first_kickoff,
      count(*) filter(where f.kickoff>=v_start and f.kickoff<v_start+case when extract(dow from v_start at time zone 'UTC')=5 then interval '4 days' else interval '7 days' end) as inside_count
    from public.league_headline_fixtures f where f.league_id=p_league_id group by f.competition,f.gameweek
  ), chosen as (
    select distinct on (r.competition) r.competition,r.gameweek
    from rounds r join public.leagues l on l.id=p_league_id
    where (l.player_pool='All Top Five' or r.competition=l.player_pool)
      and r.inside_count>0
      and ((r.competition=l.calendar_competition and r.gameweek=v_provider_round)
        or (r.competition<>l.calendar_competition and (
          (v_friday is null and r.first_kickoff>=v_start and r.first_kickoff<v_start+interval '7 days')
          or (v_friday is not null and r.inside_count>=2 and not exists (
            select 1 from weekend_clusters w
            where w.competition=r.competition and w.gameweek=r.gameweek
              and w.friday<>v_friday and w.matches>=r.inside_count
          ))
        )))
    order by r.competition,r.inside_count desc,r.gameweek asc
  )
  insert into private.gameweek_fixture_members
  select p_league_id,p_gameweek,f.fixture_id,f.competition,f.gameweek,f.kickoff
  from public.league_headline_fixtures f join chosen c on c.competition=f.competition and c.gameweek=f.gameweek
  where f.league_id=p_league_id and f.kickoff>=v_start and f.kickoff<v_start+interval '7 days';
  get diagnostics v_count=row_count;
  -- A stale plan must not create a scoring set with an incorrect lock anchor.
  if v_count=0 or (v_friday is not null and v_expected_first is distinct from
      (select min(original_kickoff) from private.gameweek_fixture_members
       where league_id=p_league_id and gameweek=p_gameweek))
  then delete from private.gameweek_fixture_sets where league_id=p_league_id and gameweek=p_gameweek;end if;
end;$$;


create or replace function private.gameweek_scoring_fixtures(p_league_id uuid,p_gameweek smallint)
returns table(fixture_id bigint,status text) language sql stable security definer set search_path='' as $$
 select m.fixture_id,case
   when f.kickoff<s.starts_at or f.kickoff>=s.ends_at then 'EXCLUDED'
   when now()>=s.ends_at and upper(f.status) in ('PST','CANC','ABD','AWD','WO') then 'EXCLUDED'
   else coalesce(upper(f.status),'UNKNOWN') end
 from private.gameweek_fixture_members m
 join private.gameweek_fixture_sets s using(league_id,gameweek)
 left join public.league_headline_fixtures f on f.league_id=m.league_id and f.fixture_id=m.fixture_id
 where m.league_id=p_league_id and m.gameweek=p_gameweek and not private.fantasy_week_is_skipped(p_league_id,p_gameweek)
$$;

create or replace function public.pending_gameweek_settlements()
returns table(league_id uuid, gameweek smallint, roster_lock_at timestamptz,
  fixtures_ready boolean, settlement_ready boolean, diagnostics jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then raise exception 'Service role required'; end if;
  return query
  with pending as materialized (
    select w.league_id, w.gameweek::smallint as gameweek, w.roster_lock_at,
      private.gameweek_settlement_diagnostics(w.league_id, w.gameweek::smallint) as diagnostic
    from public.league_transaction_windows w
    where w.roster_lock_at <= now()
      and not private.fantasy_week_is_skipped(w.league_id,w.gameweek)
      and not exists(
      select 1 from public.finalized_gameweek_locks f
      where f.league_id = w.league_id and f.gameweek = w.gameweek)
  )
  select p.league_id, p.gameweek, p.roster_lock_at,
    (p.diagnostic->>'fixturesReady')::boolean, (p.diagnostic->>'settlementReady')::boolean, p.diagnostic
  from pending p order by p.roster_lock_at, p.league_id, p.gameweek;
end;
$$;

