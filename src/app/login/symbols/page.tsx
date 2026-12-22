import { notFound } from "next/navigation";
import { preview } from "@/lib/preview-policy";
import { Animal, identities } from "@/components/team-symbol";

export default function SymbolsDemo(){
  if(!preview)notFound();
  return <main className="app-shell" style={{maxWidth:540,margin:"auto"}}>
    <p className="eyebrow">MY FANTASY XI · DRAFT ORDER</p>
    <h1>Team colors</h1>
    <section className="xi-collection">
      {identities.map(([animal,color,hex],i)=>
        <article key={animal}>
          <small>TEAM {String(i+1).padStart(2,"0")}</small>
          <Animal slot={i+1} size={76}/>
          <strong>{animal==="Bear"?"Grizzly":animal}</strong>
          <span style={{color:hex}}>{color}</span>
        </article>)}
    </section>
  </main>;
}
