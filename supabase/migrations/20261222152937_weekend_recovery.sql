create table private.void_rounds(
 league_id uuid references public.leagues on delete cascade,
 gameweek smallint, archived_pairings jsonb not null, primary key(league_id,gameweek)
);
create table private.pending_rollovers(
 league_id uuid references public.leagues on delete cascade, gameweek smallint,
 opened_at timestamptz default now(), primary key(league_id,gameweek)
);
revoke all on private.void_rounds,private.pending_rollovers from public,anon,authenticated;

grant select on private.void_rounds,private.pending_rollovers to service_role;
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
    if v_current.roster_lock_at > now() then
      return v_current.gameweek;
    end if;

    -- Use the same complete fantasy fixture set as scoring, not only its calendar competition.
    if (not exists(select 1 from public.finalized_gameweek_locks where league_id=p_league_id and gameweek=v_current.gameweek)
      and not exists(select 1 from private.pending_rollovers where league_id=p_league_id and gameweek=v_current.gameweek))
      or not exists(select 1 from public.lineup_gameweek_players
        where league_id=p_league_id and gameweek=v_current.gameweek)
    then
      return v_current.gameweek;
    end if;
  end if;

  select fixture.gameweek, min(fixture.kickoff)
  into v_gameweek, v_first_kickoff
  from public.league_headline_fixtures fixture
  where fixture.league_id = p_league_id
    and fixture.competition = v_league.calendar_competition
    and (v_current.id is null or fixture.gameweek > v_current.gameweek)
    and not exists(select 1 from private.void_rounds v where v.league_id=p_league_id and v.gameweek=fixture.gameweek)
  group by fixture.gameweek
  having v_current.id is not null or min(fixture.kickoff) > now()
  order by min(fixture.kickoff)
  limit 1;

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
$function$
;

CREATE OR REPLACE FUNCTION private.open_next_gameweek(p_league_id uuid, p_completed_gameweek smallint)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_next_gameweek integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_league_id::text,0));
  select max(gameweek) into v_next_gameweek from public.league_transaction_windows where league_id=p_league_id;
  if v_next_gameweek > p_completed_gameweek then return v_next_gameweek; end if;
  if v_next_gameweek is distinct from p_completed_gameweek::integer then return null; end if;
  if not exists(select 1 from private.pending_rollovers where league_id=p_league_id and gameweek=p_completed_gameweek)
    and not private.gameweek_scoring_fixtures_final(
    p_league_id,
    p_completed_gameweek
  ) then
    return null;
  end if;

  perform private.refresh_league_calendar(p_league_id);

  select transaction_window.gameweek
  into v_next_gameweek
  from public.league_transaction_windows transaction_window
  where transaction_window.league_id = p_league_id
  order by transaction_window.gameweek desc
  limit 1;

  if v_next_gameweek is null
    or v_next_gameweek <= p_completed_gameweek
  then
    return null;
  end if;

  insert into public.league_player_scores (
    league_id,
    gameweek,
    player_id,
    status,
    source,
    source_updated_at,
    updated_at
  )
  select
    league.id,
    v_next_gameweek,
    player.id,
    'not_started',
    'gameweek-rollover',
    now(),
    now()
  from public.leagues league
  join public.players player
    on player.active
   and (
     (
       league.player_pool = 'All Top Five'
       and player.competition in (
         'Premier League',
         'La Liga',
         'Serie A',
         'Bundesliga',
         'Ligue 1'
       )
     )
     or player.competition = league.player_pool
   )
  where league.id = p_league_id
  on conflict (league_id, gameweek, player_id) do nothing;

  perform private.randomize_gameweek_waiver_priority(
    p_league_id,
    v_next_gameweek
  );

  return v_next_gameweek;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.pending_scoring_fixtures()
 RETURNS TABLE(fixture_id bigint, status text, kickoff timestamp with time zone, events_synced_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if coalesce(auth.jwt()->>'role','')<>'service_role' then raise exception 'Service role required';end if;
 perform private.freeze_gameweek_fixtures(w.league_id,w.gameweek::smallint) from public.league_transaction_windows w where w.roster_lock_at<=now() and not exists(select 1 from public.finalized_gameweek_locks l where l.league_id=w.league_id and l.gameweek=w.gameweek);
 return query select c.fixture_id,c.status,c.kickoff,c.events_synced_at
 from public.football_fixture_cache c
 left join private.fixture_stat_evidence e on e.fixture_id=c.fixture_id
 where c.kickoff<now()-interval '4 hours'
   and (e.observed_at is null or e.observed_at<now()-interval '10 minutes')
   and upper(c.status) not in ('PST','CANC','ABD','AWD','WO')
   and (not coalesce(e.complete,false) or coalesce(cardinality(e.player_ids),0)=0
     or upper(c.status) not in ('FT','AET','PEN')
     or exists(select 1 from unnest(e.player_ids) p where not exists(
       select 1 from public.football_fixture_player_stats s where s.fixture_id=c.fixture_id
       and s.player_id=p and s.source_updated_at=e.observed_at)))
   and exists(select 1 from private.gameweek_fixture_members m
     join private.gameweek_fixture_sets s using(league_id,gameweek)
     where m.fixture_id=c.fixture_id and c.kickoff>=s.starts_at and c.kickoff<s.ends_at
       and not exists(select 1 from public.finalized_gameweek_locks l where l.league_id=m.league_id and l.gameweek=m.gameweek))
 order by e.observed_at nulls first,c.fixture_id limit 10;
end;$function$
;

-- Opening a new market never awards points. Finalization still requires complete evidence.
create function private.recover_weekend() returns void language plpgsql security definer set search_path='' as $$
declare w record; n integer;
begin
 for w in select distinct on (league_id) league_id,gameweek::smallint as gw,roster_lock_at
   from public.league_transaction_windows order by league_id,gameweek desc
 loop
  if w.roster_lock_at>now() then continue; end if;
  if not pg_try_advisory_xact_lock(hashtextextended(w.league_id::text,0)) then continue; end if;
  if exists(select from public.league_transaction_windows where league_id=w.league_id and gameweek>w.gw) then continue; end if;
  if not exists(select from public.finalized_gameweek_locks where league_id=w.league_id and gameweek=w.gw) then
   perform private.snapshot_gameweek_lineups(w.league_id,w.gw);
   if not exists(select from public.lineup_gameweek_players where league_id=w.league_id and gameweek=w.gw and captured_at>=w.roster_lock_at)
     or not exists(select from private.gameweek_scoring_fixtures(w.league_id,w.gw))
     or exists(select from private.gameweek_scoring_fixtures(w.league_id,w.gw) f
       left join public.league_headline_fixtures h on h.league_id=w.league_id and h.fixture_id=f.fixture_id
       where f.status<>'EXCLUDED' and (f.status not in ('FT','AET','PEN') or h.kickoff is null or h.kickoff>now()-interval '3 hours'))
   then continue; end if;
   insert into private.pending_rollovers(league_id,gameweek) values(w.league_id,w.gw) on conflict do nothing;
  end if;
  n:=private.open_next_gameweek(w.league_id,w.gw);
  if n is null then delete from private.pending_rollovers where league_id=w.league_id and gameweek=w.gw; end if;
 end loop;
end $$;
revoke all on function private.recover_weekend() from public,anon,authenticated;
select cron.schedule('recover-weekend-market','*/5 * * * *','select private.recover_weekend()');

create table private.squad_refresh(sent_at timestamptz primary key default now(), request_id bigint,status integer);
revoke all on private.squad_refresh from public,anon,authenticated;
create function private.refresh_daily_squads() returns void language plpgsql security definer set search_path='' as $$
declare token text;
begin
 select decrypted_secret into token from vault.decrypted_secrets where name='soccer_fantasy_cron_secret' limit 1;
 if nullif(token,'') is null then raise exception 'Missing cron credential'; end if;
 insert into private.squad_refresh(request_id) select net.http_post(
   url:='https://myfantasyxi.com/api/football/sync/players?mode=daily',
   headers:=jsonb_build_object('Authorization','Bearer '||token),body:='{}'::jsonb,timeout_milliseconds:=300000);
 delete from private.squad_refresh where sent_at<now()-interval '30 days';
end $$;
revoke all on function private.refresh_daily_squads() from public,anon,authenticated;
select cron.schedule('daily-sportmonks-squads','12 9 * * *','select private.refresh_daily_squads()');

CREATE OR REPLACE FUNCTION private.watch_scoring_completion()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_snapshot jsonb; v_retry uuid; v_ready integer; v_pruned integer;
begin
  if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('scoring-watchdog', 0)) then return null; end if;
  update private.squad_refresh s set status=coalesce(h.status_code,0)
    from net._http_response h where h.id=s.request_id and s.status is null;
  -- Preserve transport observations while pg_net still has them. Even HTTP 200
  -- is not completion unless the application explicitly acknowledged success.
  update private.scoring_runs r set http_status = h.status_code
  from net._http_response h where h.id = r.request_id and r.http_status is distinct from h.status_code;
  update private.scoring_runs r set status = 'failed', finished_at = now(),
    error = case when h.timed_out then 'HTTP request timed out before application completion'
      when h.error_msg is not null then 'HTTP transport failed before application completion'
      else 'HTTP ' || h.status_code || ' before application completion' end
  from net._http_response h where h.id = r.request_id and r.status in ('queued', 'running')
    and (coalesce(h.timed_out, false) or h.error_msg is not null or h.status_code >= 400);
  update private.scoring_runs set status = 'failed', finished_at = now(),
    error = case when status = 'queued' then 'No application start acknowledgment within 10 minutes'
      else 'No application completion acknowledgment within 10 minutes' end
  where status in ('queued', 'running') and coalesce(started_at, queued_at) < now() - interval '10 minutes';

  -- Keep three months of debugging history without unbounded two-minute logs.
  -- Retain each job's latest success/failure indefinitely for health continuity.
  -- Prune at most 1,000 terminal records per tick; unfinished work is never lost.
  with protected as materialized (
    select latest.id from (values ('scores','completed'), ('scores','failed'),
      ('wrap-gameweeks','completed'), ('wrap-gameweeks','failed')) wanted(job_name,status)
    cross join lateral (select r.id from private.scoring_runs r
      where r.job_name = wanted.job_name and r.status = wanted.status
      order by r.finished_at desc, r.id desc limit 1) latest
  ), expired as (
    select r.id from private.scoring_runs r
    where r.status in ('completed', 'failed', 'skipped')
      and r.finished_at < now() - interval '90 days'
      and r.id not in (select id from protected)
    order by r.finished_at, r.id limit 1000 for update skip locked
  )
  delete from private.scoring_runs r using expired e where r.id = e.id;
  get diagnostics v_pruned = row_count;

  -- Independent of pending provider fixtures and their live-window/hourly retry
  -- filters. Request at most one wrap retry each five minutes, only when stored
  -- fixture proof is ready. Actual publication/settlement remains in the app and
  -- its existing transaction-protected RPC, never in a second scoring engine.
  with pending as materialized (
    select w.league_id, w.gameweek, w.roster_lock_at,
      private.gameweek_settlement_diagnostics(w.league_id, w.gameweek::smallint) as d
    from public.league_transaction_windows w where w.roster_lock_at <= now()
    and not exists(select 1 from public.finalized_gameweek_locks f
      where f.league_id = w.league_id and f.gameweek = w.gameweek)
  )
  select count(*) filter(where (d->>'fixturesReady')::boolean)::integer,
    jsonb_build_object('pendingWeeks', count(*),
      'proofReadyWeeks', count(*) filter(where (d->>'fixturesReady')::boolean),
      'settlementReadyWeeks', count(*) filter(where (d->>'settlementReady')::boolean),
      'oldestPendingLockAt', min(roster_lock_at),
      'weeks', coalesce((select jsonb_agg(x.d) from
        (select d from pending order by roster_lock_at, league_id, gameweek limit 10) x), '[]'::jsonb))
  into v_ready, v_snapshot from pending;
  -- An explicitly paused recovery job must stay paused, including watchdog retries.
  if v_ready > 0 and exists(select 1 from cron.job
    where jobname = 'recover-and-wrap-completed-gameweeks' and active)
    and not exists(select 1 from private.scoring_runs
    where job_name = 'wrap-gameweeks' and queued_at > now() - interval '5 minutes') then
    v_retry := private.enqueue_scoring_run('wrap-gameweeks');
  end if;
  v_snapshot := v_snapshot || jsonb_build_object('retryRunId', v_retry,
    'squadSync',(select to_jsonb(s)-'request_id' from private.squad_refresh s order by sent_at desc limit 1),
    'missingPairings',(select coalesce(jsonb_agg(w.gameweek),'[]') from
      (select distinct on (league_id) league_id,gameweek from public.league_transaction_windows order by league_id,gameweek desc) w
      where not exists(select from public.league_matchups m where m.league_id=w.league_id and m.gameweek=w.gameweek)),
    'marketJobHealthy',exists(select from cron.job j join cron.job_run_details d using(jobid)
       where j.jobname='recover-weekend-market' and j.active and d.status='succeeded' and d.end_time>now()-interval '15 minutes'),
    'journalRetentionDays', 90, 'prunedTerminalRuns', v_pruned, 'jobs',
    (select jsonb_object_agg(j.job_name, jsonb_build_object(
      'latestRun', (select to_jsonb(r) - 'summary' from private.scoring_runs r
        where r.job_name = j.job_name order by r.queued_at desc, r.id desc limit 1),
      'lastCompletedAt', (select max(finished_at) from private.scoring_runs r
        where r.job_name = j.job_name and r.status = 'completed'),
      'lastFailedAt', (select max(finished_at) from private.scoring_runs r
        where r.job_name = j.job_name and r.status = 'failed'),
      'failedRunsLastHour', (select count(*) from private.scoring_runs r
        where r.job_name = j.job_name and r.status = 'failed' and r.finished_at > now() - interval '1 hour'),
      'completionOverdue', not exists(select 1 from private.scoring_runs r
        where r.job_name = j.job_name and r.status = 'completed'
          and r.finished_at > now() - case when j.job_name = 'scores' then interval '15 minutes' else interval '2 hours' end)
    )) from (values ('scores'), ('wrap-gameweeks')) j(job_name)));
  insert into private.scoring_watchdog_state(singleton, checked_at, diagnostics)
  values(true, now(), v_snapshot) on conflict(singleton) do update
  set checked_at = excluded.checked_at, diagnostics = excluded.diagnostics;
  return v_snapshot;
end;
$function$
;

create table private.player_repairs(
 repaired_at timestamptz default now(), sportmonks_id bigint,fixture_id bigint,prior jsonb,verified jsonb
);
revoke all on private.player_repairs from public,anon,authenticated;

-- Only reconcile a saved appearance corroborated by a separate current squad response.
create function public.repair_scoring_identity(p_fixture bigint,p_team bigint,p_player jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare
 sid bigint:=(p_player->>'id')::bigint; t public.sportmonks_teams%rowtype;
 pr public.sportmonks_player_profiles%rowtype; observed jsonb; pos public.player_position;
 label text:=nullif(trim(p_player->>'name'),''); dob date:=(p_player->>'date_of_birth')::date;
 nat text:=p_player->>'nationality_id'; pid bigint; old_dob date;
begin
 if coalesce(auth.jwt()->>'role','')<>'service_role' then raise exception 'Service role required'; end if;
 if sid is null or sid<=0 or label is null or dob is null or dob>=current_date or coalesce(nat,'')!~'^[1-9][0-9]*$' then return false; end if;
 select * into t from public.sportmonks_teams where sportmonks_id=p_team;
 if not found then return false; end if;
 select l->'player' into observed from public.sportmonks_fixture_sources s
 cross join lateral jsonb_array_elements(s.raw_data->'lineups') l
 where s.sportmonks_id=p_fixture and l->>'team_id'=p_team::text and l->>'player_id'=sid::text
 and s.captured_at>now()-interval '15 minutes';
 if observed is null or exists(select from unnest(array['id','name','date_of_birth','nationality_id','position_id']) k
   where observed->>k is distinct from p_player->>k) then return false; end if;
 lock table public.players,public.sportmonks_player_profiles in share row exclusive mode;
 select * into pr from public.sportmonks_player_profiles where sportmonks_id=sid;
 if not found or pr.club is distinct from t.club or pr.competition is distinct from t.competition then return false; end if;
 if pr.player_id is null then
  pos:=case p_player->>'position_id' when '24' then 'GK' when '25' then 'DEF' when '26' then 'MID' when '27' then 'FWD' end;
  if pos is null or pr.raw_data<>observed or exists(select from public.players p where p.sportmonks_id=sid
    or p.provider_id='sportmonks:'||sid or
    lower(extensions.unaccent(p.full_name)) in (lower(extensions.unaccent(label)),lower(extensions.unaccent(p_player->>'display_name')),lower(extensions.unaccent(p_player->>'common_name')))
    or (p.club=t.club and lower(extensions.unaccent(split_part(p.full_name,' ',-1)))=lower(extensions.unaccent(split_part(label,' ',-1)))))
    or exists(select from public.sportmonks_player_profiles a where a.sportmonks_id<>sid and a.player_id is not null
       and a.raw_data->>'date_of_birth'=dob::text and (a.club=t.club or a.raw_data->>'name'=label))
  then return false; end if;
  insert into public.players(provider_id,full_name,position,club,competition,active,sportmonks_id)
    values('sportmonks:'||sid,label,pos,t.club,t.competition,false,sid) returning id into pid;
 else
  pid:=pr.player_id;
  old_dob:=(pr.raw_data->>'date_of_birth')::date;
  if old_dob is null or pr.raw_data->>'name' is distinct from label
    or not exists(select from public.players where id=pid and sportmonks_id=sid and club=t.club and competition=t.competition)
    or not ((old_dob=dob and pr.raw_data->>'nationality_id' is distinct from nat)
         or (abs(old_dob-dob)=1 and coalesce(pr.raw_data->>'nationality_id','')=nat))
    or exists(select from public.sportmonks_player_profiles a where a.player_id=pid and a.sportmonks_id<>sid
       and a.raw_data->>'date_of_birth'<>dob::text)
  then return false; end if;
 end if;
 insert into private.player_repairs(sportmonks_id,fixture_id,prior,verified) values(sid,p_fixture,to_jsonb(pr),p_player);
 update public.sportmonks_player_profiles set player_id=pid,raw_data=pr.raw_data||jsonb_strip_nulls(observed),observed_at=now() where sportmonks_id=sid;
 return true;
end $$;
revoke all on function public.repair_scoring_identity(bigint,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.repair_scoring_identity(bigint,bigint,jsonb) to service_role;

-- Preserve matchup IDs and opponents; no real-world fixture is moved.
do $$
declare lid uuid:='9dec3905-0882-46a8-a5a5-d87c79c3ac9c'; saved jsonb;
begin
 if not exists(select from public.leagues where id=lid) then return; end if;
 perform pg_advisory_xact_lock(hashtextextended(lid::text,0));
 perform 1 from public.league_matchups where league_id=lid and gameweek in (18,19) for update;
 select jsonb_agg(to_jsonb(m)) into saved from public.league_matchups m
 where league_id=lid and gameweek=18 and status='scheduled' and home_score=0 and away_score=0;
 if coalesce(jsonb_array_length(saved),0)<>5
   or (select count(*) from public.league_matchups where league_id=lid and gameweek in (18,19))<>5
   or exists(select from public.league_transaction_windows where league_id=lid and gameweek>=18)
   or exists(select from public.league_player_scores where league_id=lid and gameweek in (18,19))
   or exists(select from public.lineup_gameweek_players where league_id=lid and gameweek in (18,19))
 then raise exception 'Unexpected schedule or scoring state; aborting skip'; end if;
 insert into private.void_rounds values(lid,13,'[]'),(lid,18,saved);
 update public.league_matchups set gameweek=19 where league_id=lid and gameweek=18;
end $$;
