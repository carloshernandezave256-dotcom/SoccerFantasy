create or replace function private.has_full_lineup(l uuid,u uuid) returns boolean language sql stable set search_path='' as $$
select count(*)=18 and count(*) filter(where is_starter)=11 and count(distinct pitch_order) filter(where is_starter)=11 and count(distinct bench_order) filter(where not is_starter and bench_order between 1 and 7)=7 and count(d.player_id)=18 from public.lineup_players a left join public.draft_picks d using(league_id,user_id,player_id) where a.league_id=l and a.user_id=u
$$;
revoke all on function private.has_full_lineup(uuid,uuid) from public,anon,authenticated;
do $patch$
declare s text; k text; t text; col text;
begin
s:=pg_get_functiondef('private.process_due_waivers()'::regprocedure);
foreach col in array array['drop','release'] loop
 t:=case col when 'drop' then 'waiver_claims' else 'auction_contract_offers' end;
 k:='delete from public.lineup_players
          where league_id = w.league_id
            and user_id = c.user_id
            and player_id = c.'||col||'_player_id;';
 if strpos(s,k)=0 then raise exception 'Unexpected waiver definition'; end if;
 s:=replace(s,k,format($body$if not private.has_full_lineup(w.league_id,c.user_id) then
            update public.%I set status='unsuccessful',processed_at=now(),note='Save a complete lineup before claiming' where id=c.id;
            continue;
          end if;
          %s
          if not found then raise exception 'Missing outgoing slot';end if;$body$,t,replace(k,'delete from public.lineup_players','update public.lineup_players set player_id=c.add_player_id,updated_at=now()')));
end loop;
execute s;
s:=pg_get_functiondef('public.pickup_free_agent(uuid,bigint,bigint)'::regprocedure);
if strpos(s,'delete from public.lineup_players')=0 then raise exception 'Unexpected pickup definition';end if;
execute replace(s,'delete from public.lineup_players',$body$if not private.has_full_lineup(p_league_id,v_user) then raise exception 'Save your full lineup before a pickup';end if;
  update public.lineup_players set player_id=p_add_player_id,updated_at=now()$body$);
s:=pg_get_functiondef('public.save_lineup(uuid,bigint[],bigint[],bigint)'::regprocedure);
execute replace(replace(s,'perform private.validate_exception_lineup','perform pg_advisory_xact_lock(hashtextextended(p_league_id::text,0));
  perform private.validate_exception_lineup'),'delete from public.lineup_players',$body$if v_format<>'pack' then
    p_bench:=coalesce(p_bench,'{}') || array(select d.player_id from public.draft_picks d left join public.lineup_players lp using(league_id,user_id,player_id)
      where d.league_id=p_league_id and d.user_id=v_user and not(d.player_id=any(p_starters||coalesce(p_bench,'{}'))) order by lp.bench_order nulls last,d.pick_number);
    if cardinality(p_bench)>7 then raise exception 'Too many reserves';end if;
  end if;
  delete from public.lineup_players$body$);
s:=pg_get_functiondef('private.snapshot_gameweek_lineups(uuid,smallint)'::regprocedure);
execute replace(replace(s,'(existing_bench + missing_order)::smallint',$body$(array(select slot::smallint from generate_series(1,7) slot where not exists(select from public.lineup_gameweek_players b where b.league_id=missing.league_id and b.gameweek=p_gameweek and b.user_id=missing.user_id and b.bench_order=slot) order by slot))[missing_order::int]$body$),'  on conflict do nothing;
end;', $body$  on conflict do nothing;
  if v_lock_at is not null and exists(
    select 1 from public.draft_picks d left join public.lineup_gameweek_players a on a.league_id=d.league_id and a.user_id=d.user_id and a.player_id=d.player_id and a.gameweek=p_gameweek
    where d.league_id=p_league_id group by d.user_id having count(*)=18 and (count(a.player_id)<>18 or count(distinct a.pitch_order) filter(where a.is_starter)<>11 or count(distinct a.bench_order) filter(where not a.is_starter and a.bench_order between 1 and 7)<>7)
  ) then raise exception 'Incomplete lineup at kickoff';end if;
end;$body$);
end $patch$;
