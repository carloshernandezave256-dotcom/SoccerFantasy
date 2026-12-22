"use client";
import {RecentForm} from "./recent-form";
import {DoubtfulNotice} from "./doubtful-warning";

import {useEffect,useMemo,useState} from "react";
import {supabase} from "@/lib/supabase";
import {isTerminalMatchStatus} from "@/lib/scoring";
import {fixtureOpponent,isPlayersClub,fixtureVenue,type PlayerFixture} from "@/lib/player-fixtures";

type Player={id:number;full_name:string;position:string;club:string;competition?:string;photo_url?:string|null;injured?:boolean;injury_type?:string|null;injury_reason?:string|null;expected_return?:string|null;fotmob_expected_return?:string|null};
type ScoreRow={fixture_id:number;gameweek:number;kickoff:string;rating:number|null;minutes:number;goals:number;assists:number;shots_on_target:number;completed_passes:number;tackles_won:number;saves:number;goals_conceded:number;yellow_cards:number;red_cards:number;status:string;home_team:string;away_team:string;home_score:number|null;away_score:number|null;points:number};
type Fixture=PlayerFixture&{home_score:number|null;away_score:number|null};

function returnLabel(value:string){const date=new Date(`${value}T12:00:00`);return Number.isNaN(date.getTime())?value:date.toLocaleDateString([], {month:"short",day:"numeric",year:"numeric"})}
function isSuspension(player:Player){const value=`${player.injury_type??""} ${player.injury_reason??""}`.toLowerCase();return value.includes("susp")||value.includes("red card")}

export function PlayerStatsDialog({leagueId,player,onClose}:{leagueId:string;player:Player;onClose:()=>void}){
  const[scores,setScores]=useState<ScoreRow[]>([]),[fixtures,setFixtures]=useState<Fixture[]>([]),[loading,setLoading]=useState(true),[refreshVersion,setRefreshVersion]=useState(0);
  const [ledgers,setLedgers]=useState<{gameweek:number;fantasy_points:number;score_ledger:{label:string;points:number;detail:string}[]}[]>([]);
  useEffect(()=>{
    let active=true;
    void(async()=>{
      const [ledgerResult,scoreResult,fixtureResult]=await Promise.all([
        supabase.from("league_player_scores").select("gameweek,fantasy_points,score_ledger").eq("league_id",leagueId).eq("player_id",player.id).order("gameweek",{ascending:false}).limit(5),
        supabase.rpc("player_season_history",{p_player_id:player.id}),supabase.from("league_headline_fixtures").select("fixture_id,gameweek,competition,kickoff,status,home_team,away_team,home_score,away_score").eq("league_id",leagueId).order("kickoff",{ascending:true})]);
      if(!active)return;
      setLedgers((ledgerResult.data??[]).filter(d=>Array.isArray(d.score_ledger)&&d.score_ledger.length));
      setScores((scoreResult.data??[]) as ScoreRow[]);setFixtures(((fixtureResult.data??[]) as Fixture[]).filter(fixture=>isPlayersClub(fixture.home_team,player.club)||isPlayersClub(fixture.away_team,player.club)));setLoading(false)})();return()=>{active=false}},[leagueId,player.id,player.club,refreshVersion]);
  useEffect(()=>{const refresh=()=>setRefreshVersion(version=>version+1);const channel=supabase.channel(`player-profile-scores-${leagueId}-${player.id}`).on("postgres_changes",{event:"*",schema:"public",table:"league_player_scores",filter:`league_id=eq.${leagueId}`},refresh).subscribe();const heartbeat=window.setInterval(()=>{if(document.visibilityState==="visible")refresh()},15000);const refreshWhenVisible=()=>{if(document.visibilityState==="visible")refresh()};window.addEventListener("pageshow",refresh);document.addEventListener("visibilitychange",refreshWhenVisible);return()=>{window.clearInterval(heartbeat);window.removeEventListener("pageshow",refresh);document.removeEventListener("visibilitychange",refreshWhenVisible);void supabase.removeChannel(channel)}},[leagueId,player.id]);
  const totals=useMemo(()=>scores.reduce((all,row)=>{all.points+=Number(row.points);all.appearances+=row.minutes>0?1:0;all.minutes+=row.minutes;all.goals+=row.goals;all.assists+=row.assists;all.shotsOnTarget+=row.shots_on_target;all.tacklesWon+=row.tackles_won;all.completedPasses+=row.completed_passes;all.saves+=row.saves;all.cleanSheets+=row.minutes>0&&row.goals_conceded===0&&isTerminalMatchStatus(row.status)&&(player.position==="GK"||player.position==="DEF")?1:0;return all},{points:0,appearances:0,minutes:0,goals:0,assists:0,shotsOnTarget:0,tacklesWon:0,completedPasses:0,saves:0,cleanSheets:0}),[scores,player.position]);
  const completed=new Set(["FT","AET","PEN"]),now=Date.now();
  const nextFixture=fixtures.find(fixture=>!completed.has(fixture.status)&&new Date(fixture.kickoff).getTime()>=now-3*60*60*1000)??null;

  const venue=(fixture:Fixture)=>fixtureVenue(fixture,player.club);
  const suspension=isSuspension(player);
  const availabilityTitle=player.injury_reason??player.injury_type??"Unavailable";
  const expectedReturn=player.expected_return;
  return <div className="waiver-overlay stats-overlay" role="dialog" aria-modal="true" aria-label={`${player.full_name} statistics`} onClick={onClose}><section className="panel player-stats-dialog" onClick={event=>event.stopPropagation()}><button className="stats-close" onClick={onClose} aria-label="Close player statistics">×</button><div className="player-profile-face">{player.photo_url?<img className="player-profile-headshot" src={player.photo_url} alt={`${player.full_name} headshot`} onError={event=>{event.currentTarget.style.display="none"}}/>:null}{player.injured?<span className="injury-cross profile-injury-cross" title={availabilityTitle} aria-label={suspension?"Player suspended":"Player unavailable"}>{suspension?"":"✚"}</span>:null}</div><p className="eyebrow">PLAYER PROFILE</p><h2>{player.full_name}</h2><p>{player.position} · {player.club}{player.competition?` · ${player.competition}`:""}</p>{player.injured?<div className="player-injury-card"><span className="injury-cross" title={availabilityTitle} aria-hidden="true">{suspension?"":"✚"}</span><div><small>{player.injury_type??(suspension?"SUSPENSION":"INJURY")}</small><strong>{player.injury_reason??(suspension?"Suspended":"Availability concern")}</strong>{expectedReturn?<span>Expected return: {returnLabel(expectedReturn)}</span>:null}</div></div>:null}<DoubtfulNotice playerId={player.id}/><div className="player-next-match"><small>NEXT MATCH</small>{nextFixture?<><strong>vs {fixtureOpponent(nextFixture,player.club)}</strong><span>{venue(nextFixture)} · {new Date(nextFixture.kickoff).toLocaleString([], {weekday:"short",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})} · GW {nextFixture.gameweek}</span></>:<><strong>Fixture to be confirmed</strong><span>The next API fixture has not been synchronized yet.</span></>}</div><div className="stats-hero"><strong>{totals.points}</strong><span>SEASON FANTASY POINTS</span></div>
    <RecentForm key={player.id} matches={scores} club={player.club} loading={loading}/>
    <div className="stats-grid"><div><b>{totals.appearances}</b><small>Apps</small></div><div><b>{totals.minutes}</b><small>Minutes</small></div><div><b>{totals.goals}</b><small>Goals</small></div><div><b>{totals.assists}</b><small>Assists</small></div><div><b>{totals.shotsOnTarget}</b><small>Shots on target</small></div>{player.position!=="MID"?<div><b>{totals.tacklesWon}</b><small>Tackles won</small></div>:null}<div><b>{totals.completedPasses}</b><small>Passes</small></div><div><b>{player.position==="GK"?totals.saves:totals.cleanSheets}</b><small>{player.position==="GK"?"Saves":"Clean sheets"}</small></div></div>{ledgers.length>0&&<details className="xi-ledger"><summary>Gameweek points breakdown</summary>{ledgers.map(row=><details key={row.gameweek}><summary>GW {row.gameweek} · {row.fantasy_points} FP</summary>{row.score_ledger.map((entry,i)=><div key={i}><span>{entry.label}<small>{entry.detail}</small></span><b style={{color:entry.points<0?"var(--red)":"var(--lime)"}}>{entry.points>0?"+":""}{entry.points}</b></div>)}</details>)}</details>}
  </section></div>;
}
