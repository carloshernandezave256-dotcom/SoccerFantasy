-- Retain the existing season history and attach only the five visible ledgers.
create or replace function public.player_form_history(p_player_id bigint)
returns table(fixture_id bigint,gameweek integer,kickoff timestamptz,status text,home_team text,away_team text,
  home_score integer,away_score integer,rating numeric,minutes integer,goals integer,assists integer,
  shots_on_target integer,completed_passes integer,tackles_won integer,saves integer,goals_conceded integer,
  yellow_cards integer,red_cards integer,man_of_the_match boolean,points integer,score_ledger jsonb)
language plpgsql stable security definer set search_path='' as $$
begin
  if (select auth.uid()) is null then raise exception 'Authentication required'; end if;
  return query
  with history as materialized (
    select * from public.player_season_history(p_player_id)
  ), recent as (
    select h.fixture_id from history h
    where upper(h.status) in ('FT','FINAL','AET','PEN')
    order by h.kickoff desc,h.fixture_id desc limit 5
  )
  select h.*,s.score_ledger
  from history h
  left join recent r on r.fixture_id=h.fixture_id
  left join public.football_fixture_player_stats s on s.player_id=p_player_id and s.fixture_id=r.fixture_id
  order by h.kickoff desc,h.fixture_id desc;
end $$;
revoke all on function public.player_form_history(bigint) from public,anon;
grant execute on function public.player_form_history(bigint) to authenticated;
