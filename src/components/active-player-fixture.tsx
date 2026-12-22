"use client";

import {useEffect,useState} from "react";
import {fixturesForFantasyWeek} from "@/lib/fantasy-week-window";
import {weekAbsence,fixtureForClub,fixtureOpponent,fixtureVenue,type PlayerFixture} from "@/lib/player-fixtures";
import {createExpiringRequestCache} from "@/lib/expiring-request-cache";
import {supabase} from "@/lib/supabase";


type WindowRow={gameweek:number;roster_lock_at:string};
type WeekScore={player_id:number;status:string;minutes:number;stats_received:boolean;fantasy_points:number};
type Schedule={fixtures:PlayerFixture[];scores:WeekScore[]};
const fixtureCache=createExpiringRequestCache<Schedule>(5*60*1000);
let fixtureUser:string|undefined;
supabase.auth.onAuthStateChange((_event,session)=>{
  if(fixtureUser!==session?.user.id){fixtureUser=session?.user.id;fixtureCache.clear()}
});
function loadActiveWeekFixtures(leagueId:string){
  return fixtureCache.load(leagueId,async()=>{
    const[windowResult,leagueResult]=await Promise.all([
      supabase.rpc("transaction_window",{p_league_id:leagueId}),
      supabase.rpc("league_settings",{p_league_id:leagueId}),
    ]);
    if(windowResult.error)throw windowResult.error;
    if(leagueResult.error)throw leagueResult.error;
    const window=((windowResult.data??[]) as WindowRow[])[0];
    const calendarCompetition=((leagueResult.data??[]) as {calendar_competition?:string}[])[0]?.calendar_competition;
    if(!window||!calendarCompetition)return {fixtures:[],scores:[]};
    const lockDate=new Date(window.roster_lock_at);
    const startsAt=new Date(Date.UTC(lockDate.getUTCFullYear(),lockDate.getUTCMonth(),lockDate.getUTCDate()));
    const endsAt=new Date(startsAt.getTime()+7*24*60*60*1000-1);
    const{data,error}=await supabase.from("league_headline_fixtures")
      .select("fixture_id,gameweek,competition,kickoff,status,home_team,away_team,home_score,away_score")
      .eq("league_id",leagueId)
      .gte("kickoff",startsAt.toISOString())
      .lte("kickoff",endsAt.toISOString())
      .order("kickoff",{ascending:true});
    if(error)throw error;
    const fixtures=(data??[]) as PlayerFixture[];
    const selected=fixturesForFantasyWeek(
      fixtures.map(fixture=>({...fixture,officialRound:fixture.gameweek})),
      {startsAt:startsAt.toISOString(),endsAt:endsAt.toISOString()},
      {[calendarCompetition]:window.gameweek},
    );
    const {data:scores}=selected.some(f=>/^(FT|AET|PEN|FINAL)$/i.test(f.status))
      ?await supabase.from("league_player_scores").select("player_id,status,minutes,stats_received,fantasy_points")
        .eq("league_id",leagueId).eq("gameweek",window.gameweek).eq("status","final").eq("minutes",0).eq("stats_received",true)
      :{data:[]};
    return {fixtures:selected,scores:(scores??[]) as WeekScore[]};
  });
}

export function ActivePlayerFixture({leagueId,club,playerId,className=""}:{leagueId:string;playerId?:number;club:string;className?:string}){
  const[score,setScore]=useState<WeekScore>();
  const[known,setKnown]=useState(false);
  const[fixture,setFixture]=useState<PlayerFixture|null>(null);
  useEffect(()=>{
    let active=true;
    let request=0;
    const refresh=()=>{
      if(!active)return;
      const version=++request;
      setScore(undefined);setKnown(false);setFixture(null);
      if(leagueId)void loadActiveWeekFixtures(leagueId)
        .then(({fixtures,scores})=>{if(active&&version===request){setScore(scores.find(s=>s.player_id===playerId));setFixture(fixtureForClub(fixtures,club));setKnown(fixtures.length>0)}})
        .catch(()=>{if(active&&version===request)setFixture(null)});
    };
    refresh();
    const timer=window.setInterval(refresh,5*60*1000);
    const {data:{subscription}}=supabase.auth.onAuthStateChange(event=>{
      if(event==="SIGNED_IN"||event==="SIGNED_OUT")queueMicrotask(refresh);
    });
    return()=>{active=false;window.clearInterval(timer);subscription.unsubscribe()};
  },[leagueId,club,playerId]);
  const absence=weekAbsence(fixture,known,score);
  if(absence)return <span className="active-player-fixture xi-no-match"><b>{absence}</b></span>;
  if(!fixture)return null;
  return <span className={`active-player-fixture ${className}`.trim()}><b>{fixtureVenue(fixture,club)==="Home"?"vs":"@"} {fixtureOpponent(fixture,club)}</b><i>{new Date(fixture.kickoff).toLocaleString([], {weekday:"short",hour:"numeric",minute:"2-digit"})}</i></span>;
}
