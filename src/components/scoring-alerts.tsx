"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import {supabase} from "@/lib/supabase";

type Health={
 checkedAt:string|null; watchdogStale:boolean;
 diagnostics?:{
  marketJobHealthy:boolean; missingPairings:number[];
  squadSync?:{sent_at:string;status:number|null};
  jobs:Record<string,{completionOverdue:boolean}>;
  weeks:Array<{gameweek:number;fixturesReady:boolean;settlementReady:boolean;
   pendingLockedPlayerIds:number[];fixtures:Array<{fixtureId:number;status:string;complete:boolean;
    reason:string;staleAttempt:boolean;missingPlayerIds:number[]}>}>;
 };
};

function blockers(h:Health){
 const alerts:string[]=[];
 const d=h.diagnostics;
 if(h.watchdogStale||!d) alerts.push("Scoring monitor has stopped reporting.");
 if(!d)return alerts;
 if(d.marketJobHealthy===false)alerts.push("Market rollover check is overdue.");
 for(const week of d.missingPairings??[])alerts.push("Week "+week+" has no matchups.");
 for(const [name,job] of Object.entries(d.jobs)){
  if(job.completionOverdue)alerts.push(name+" has not completed on time.");
 }
 const squad=d.squadSync;
 if(squad){
  const age=Date.now()-Date.parse(squad.sent_at);
  if(age>26*3600000||(squad.status===null?age>600000:squad.status!==200))alerts.push("Daily squad sync failed or is overdue.");
 }
 for(const w of d.weeks){
  const prefix="Week "+w.gameweek+" · ";
  if(!w.fixtures.length)alerts.push(prefix+"no fixtures captured.");
  for(const f of w.fixtures){
   if(!f.complete&&(f.staleAttempt||["FT","AET","PEN","UNKNOWN"].includes(f.status))){
    alerts.push(prefix+"fixture "+f.fixtureId+": "+(f.missingPlayerIds.length?"missing stats for "+f.missingPlayerIds.join(", "):f.reason));
   }
  }
  if(w.fixturesReady&&!w.settlementReady)alerts.push(prefix+(w.pendingLockedPlayerIds.length?
   "waiting for scores for player IDs "+w.pendingLockedPlayerIds.join(", "):"check saved lineups."));
 }
 return alerts;
}

export function ScoringAlerts({compact=false}:{compact?:boolean}){
 const [health,setHealth]=useState<Health>();
 const [error,setError]=useState(false);
 useEffect(()=>{
  let active=true;
  async function refresh(){
   try{
    const {data:{session}}=await supabase.auth.getSession();
    if(!session)return;
    const response=await fetch("/api/developer/scoring-health",{headers:{Authorization:"Bearer "+session.access_token},cache:"no-store"});
    if(!response.ok)throw Error();
    const data=await response.json();
    if(active){setHealth(data);setError(false);}
   }catch{if(active)setError(true);}
  }
  void refresh();
  const timer=setInterval(refresh,120000);
  return ()=>{active=false;clearInterval(timer);};
 },[]);
 const alerts=error?["Unable to check scoring automation."]:health?blockers(health):[];
 if(compact)return alerts.length?<Link role="alert" href="/developer#rollover" style={{color:"#ffc44c",fontSize:13}}>Scoring ({alerts.length})</Link>:null;
 return <section className="panel" id="rollover">
  <p className="eyebrow">SCORING &amp; ROLLOVER</p>
  <h2>{alerts.length?"Needs attention":health?"No blockers detected":"Checking…"}</h2>
  {alerts.length>0&&<ul role="alert">{alerts.map((alert,i)=><li key={i}>{alert}</li>)}</ul>}
  {health?.checkedAt&&<small>Last check: {new Date(health.checkedAt).toLocaleString()}</small>}
 </section>;
}
