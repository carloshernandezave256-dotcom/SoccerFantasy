"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import {supabase} from "@/lib/supabase";
import {isConfirmedSkippedWeek} from "@/lib/confirmed-week-skip";

type Match = {id:string;gameweek:number;home_user_id:string;away_user_id:string;home_score:number;away_score:number;status:string};
export function LeagueRounds({leagueId,week,managers,activity}:{leagueId:string;week?:number;managers:{user_id:string;team_name:string}[];activity:boolean}){
 const [rows,setRows]=useState<Match[]>([]);
 const [selected,pick]=useState<number>();
 const [state,message]=useState("Loading schedule…");
 useEffect(()=>{
  let mounted=true;
  void supabase.from("league_matchups").select("id,gameweek,home_user_id,away_user_id,home_score,away_score,status")
   .eq("league_id",leagueId).order("gameweek").order("id").then(({data,error})=>{
    if(!mounted)return;
    setRows((data??[]).filter(m=>m.status==="final"||!isConfirmedSkippedWeek(leagueId,m.gameweek)));
    message(error?error.message:"No matchups yet.");
   });
  return ()=>{mounted=false};
 },[leagueId]);
 const weeks=[...new Set(rows.map(m=>m.gameweek))];
 const current=selected??weeks.find(w=>w>=(week??1))??weeks.at(-1);
 const name=(id:string)=>managers.find(m=>m.user_id===id)?.team_name??"Manager";
 const fixtures=activity?rows.filter(m=>m.status==="final").reverse().slice(0,15):rows.filter(m=>m.gameweek===current);
 return <section className="panel xi-rounds">
  <div className="section-row"><h2>{activity?"Recent results":"Schedule"}</h2>
  {!activity&&weeks.length>0&&<select aria-label="Gameweek" value={current} onChange={e=>pick(Number(e.target.value))}>{weeks.map(w=><option key={w} value={w}>GW {w}</option>)}</select>}</div>
  {fixtures.length===0?<p>{rows.length?"No completed matchups yet.":state}</p>:fixtures.map(m=>
    <Link key={m.id} href={`/matchup?league=${leagueId}&week=${m.gameweek}&match=${m.id}`}>
      <span>{name(m.home_user_id)}</span><b>{activity&&<small>GW {m.gameweek}</small>}{m.status==="scheduled"?"vs":m.home_score+" – "+m.away_score}</b><span>{name(m.away_user_id)}</span>
    </Link>)}
 </section>
}
