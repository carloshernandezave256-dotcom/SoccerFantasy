"use client";
import {useState} from "react";
import {isPlayersClub} from "@/lib/player-fixtures";

type Match={
  fixture_id:number; kickoff:string; status:string; points:number|string;
  home_team:string; away_team:string; minutes:number; rating:number|null;
  home_score:number|null; away_score:number|null;
};

export function lastFive(matches:Match[]){
  return matches.filter(m=>/^(FT|FINAL|AET|PEN)$/i.test(m.status))
    .sort((a,b)=>Date.parse(a.kickoff)-Date.parse(b.kickoff))
    .slice(-5);
}

export function RecentForm({matches,club,loading}:{matches:Match[];club:string;loading:boolean}){
  const [selected,select]=useState<number>();
  const rows=lastFive(matches);
  const active=rows.find(m=>m.fixture_id===selected)??rows.at(-1);
  if(loading)return <p>Loading match form…</p>;
  if(!active)return <p className="ledger-history-empty">No completed matches yet.</p>;
  const values=rows.map(row=>Number(row.points));
  const high=Math.max(1,...values), low=Math.min(0,...values);
  const scale=76/(high-low), zero=high*scale;
  const opponent=(m:Match)=>isPlayersClub(m.home_team,club)?m.away_team:m.home_team;
  const date=(m:Match)=>new Date(m.kickoff).toLocaleDateString(undefined,{month:"short",day:"numeric"});
  const home=isPlayersClub(active.home_team,club);
  return <section className="xi-form" aria-label="Recent fantasy points">
    <header><strong>Last 5 matches</strong><small>Fantasy points</small></header>
    <div className="xi-bars">
      {rows.map((row,i)=>{
        const pts=values[i];
        return <button key={row.fixture_id} type="button" aria-pressed={active===row}
          aria-label={date(row)+", "+opponent(row)+", "+pts+" fantasy points"}
          onClick={()=>select(row.fixture_id)}>
          <b>{pts}</b>
          <span className="xi-track">
            <i style={{top:zero}}/>
            <em style={{top:zero-Math.max(0,pts)*scale,height:Math.max(3,Math.abs(pts)*scale),background:pts<0?"#ff7986":pts===0?"#97a7a3":"#bdff43"}}/>
          </span>
          <small>{opponent(row)}</small>
        </button>;
      })}
    </div>
    <div className="xi-form-detail" aria-live="polite">
      <strong>{date(active)} · {home?"vs":"@"} {opponent(active)}
        {active.home_score!=null&&active.away_score!=null&&
          (" · "+(home?active.home_score:active.away_score)+"–"+(home?active.away_score:active.home_score))}
      </strong>
      <small>{active.minutes} min{active.rating!=null?" · "+Number(active.rating).toFixed(1)+" rating":""} · {Number(active.points)} FP</small>
    </div>
  </section>;
}
