import { notFound } from "next/navigation";
import { preview } from "@/lib/preview-policy";
import { TeamSettings, TeamSymbol } from "@/components/team-symbol";

export default function SymbolsDemo(){
  if(!preview)notFound();
  const members=["Charlie Black","Northside FC","United","City","Athletic","Rovers","Wanderers","Sporting","Racing","Dynamo"].map((team_name,i)=>({team_name,user_id:i?"demo-"+i:"demo-jaguar"}));
  const props={members,league:"symbols-demo",id:members[0].user_id};
  return <main className="app-shell home-dashboard" style={{maxWidth:510,display:"block",margin:"auto"}}>
    <p className="eyebrow">MATCHUP PREVIEW · SAMPLE TEAMS</p>
    <section className="panel xi-duel">
      <div className="home-scoreboard">
        <div className="home-score-team mine"><TeamSymbol {...props}/><span>Charlie Black</span></div>
        <b>VS</b>
        <div className="home-score-team"><TeamSymbol {...props} id="demo-1"/><span>Northside FC</span></div>
      </div>
    </section>
    <TeamSettings {...props} demo/>
    <p className="eyebrow" style={{marginTop:32}}>SAMPLE LEAGUE</p>
    {members.slice(1).map(m=><div key={m.user_id} style={{display:"flex",gap:14,alignItems:"center",padding:10,borderBottom:"1px solid #ffffff22"}}><TeamSymbol {...props} id={m.user_id} size={32}/>{m.team_name}</div>)}
  </main>;
}
