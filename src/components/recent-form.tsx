"use client";
import {useId,useState} from "react";
import {isPlayersClub} from "@/lib/player-fixtures";

type Match={
  score_ledger?:{label:string;detail:string;points:number}[]|null;
  fixture_id:number; kickoff:string; status:string; points:number|string;
  home_team:string; away_team:string; minutes:number; rating:number|null;
  home_score:number|null; away_score:number|null;
};

export function lastFive(matches:Match[]){
  return matches.filter(m=>/^(FT|FINAL|AET|PEN)$/i.test(m.status))
    .sort((a,b)=>Date.parse(a.kickoff)-Date.parse(b.kickoff)||a.fixture_id-b.fixture_id)
    .slice(-5);
}

export function RecentForm({matches,club,loading}:{matches:Match[];club:string;loading:boolean}){
  const ledgerId=useId();
  const [selected,select]=useState<number>();
  const [expanded,setExpanded]=useState(false);
  const rows=lastFive(matches);
  const active=rows.find(m=>m.fixture_id===selected)??rows.at(-1);
  if(loading)return <p>Loading match form…</p>;
  if(!active)return <p className="ledger-history-empty">No completed matches yet.</p>;
  const open=expanded&&selected===active.fixture_id;
  const entries=active.score_ledger;
  const values=rows.map(row=>Number(row.points));
  const high=Math.max(1,...values), low=Math.min(0,...values);
  const scale=76/(high-low), zero=high*scale;
  const opponent=(m:Match)=>isPlayersClub(m.home_team,club)?m.away_team:m.home_team;
  const date=(m:Match)=>new Date(m.kickoff).toLocaleDateString(undefined,{month:"short",day:"numeric"});
  const home=isPlayersClub(active.home_team,club);
  return <section className="xi-form" aria-label="Recent fantasy points">
    <header><strong>Last 5 matches</strong><small>Fantasy points</small></header>
    <small>Tap a bar for the points breakdown</small>
    <div className="xi-bars">
      {rows.map((row,i)=>{
        const pts=values[i];
        return <button key={row.fixture_id} type="button" aria-pressed={active===row}
          aria-label={date(row)+", "+opponent(row)+", "+pts+" fantasy points"}
          aria-expanded={open&&active===row} aria-controls={ledgerId}
          onClick={()=>{select(row.fixture_id);setExpanded(!open||active!==row)}}>
          <b>{row.minutes===0&&pts===0?"DNP":pts}</b>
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
      <small>{active.minutes===0&&Number(active.points)===0?"Did not play":active.minutes+" min"}{active.rating!=null?" · "+Number(active.rating).toFixed(1)+" rating":""} · {Number(active.points)} FP</small>
    </div>
    <div className="xi-match-ledger" id={ledgerId} hidden={!open} aria-live="polite">
      {open&&<>
        <h4>Match points</h4>
        {entries?.length?entries.map((entry,index)=>
          <div className="xi-score-line" key={index}>
            <span>{entry.label}<small>{entry.detail}</small></span>
            <b style={{color:entry.points<0?"#ff7986":"#bdff43"}}>{entry.points>0?"+":""}{entry.points}</b>
          </div>
        ):<p>{entries&&Number(active.points)===0?"No scoring events recorded.":"Breakdown unavailable for this match."}</p>}
        <div className="xi-score-line"><strong>Match total</strong><b>{Number(active.points)} FP</b></div>
      </>}
    </div>
  </section>;
}

type SeasonMatch=Match & {
  goals:number; assists:number; shots_on_target:number; completed_passes:number;
  tackles_won:number; saves:number; goals_conceded:number;
};

export function SeasonSummary({matches,position}:{matches:SeasonMatch[];position:string}){
  if(!matches.length)return null;
  const sum=(key:keyof SeasonMatch)=>matches.reduce((n,m)=>n+Number(m[key]??0),0);
  const apps=matches.filter(m=>m.minutes>0);
  const clean=apps.filter(m=>m.goals_conceded===0&&/^(FT|FINAL|AET|PEN)$/i.test(m.status)).length;
  const defensive=position==="GK"||position==="DEF";
  const stats=[
    ["Apps",apps.length],["Minutes",sum("minutes")],["Goals",sum("goals")],["Assists",sum("assists")],
    ["Shots on target",sum("shots_on_target")],["Passes",sum("completed_passes")],
    position==="GK"?["Saves",sum("saves")]:["Tackles won",sum("tackles_won")],
    defensive?["Clean sheets",clean]:["FP / app",apps.length?(sum("points")/apps.length).toFixed(1):"—"]
  ];
  return <section className="xi-season">
    <header><strong>Season totals</strong><b>{sum("points")} FP</b></header>
    <dl>{stats.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  </section>;
}
