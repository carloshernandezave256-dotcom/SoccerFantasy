"use client";
import {useEffect,useRef,useState,useSyncExternalStore} from "react";
import masks from "./animal-masks.json";
import {supabase} from "@/lib/supabase";
import {preview} from "@/lib/preview-policy";

type Animal=keyof typeof masks;
const animals=Object.keys(masks) as Animal[];
const colors=["#bdff43","#ffcf31","#ff822e","#c389ff","#ef9962","#29ecff","#34ec87","#ff525f","#ff70be","#dbbcff","#ff6336","#ffffff","#5294ff","#2ef7dd","#ff4599","#ffaf23","#bb80ff","#afffd9","#ff8073"];
type Member={user_id:string;team_name:string};
type Look={animal:Animal;color:string};
type Props={league:string;members:Member[];id?:string|null};
const owner=(m:Member)=>m.user_id.startsWith("2116b2c2")||m.user_id==="demo-jaguar";

export function assignSymbols(members:Member[],raw:string){
  let saved:Record<string,Look>={};
  try{saved=JSON.parse(raw)||{}}catch{}
  const result=new Map<string,Look>();
  const sorted=[...members].sort((a,b)=>a.user_id.localeCompare(b.user_id));
  const reserved=sorted.find(owner);
  const used=new Set<Animal>();
  if(reserved)used.add("Jaguar");
  for(const m of sorted){
    const pick=saved[m.user_id];
    if(!pick||!animals.includes(pick.animal)||!/^#[0-9a-f]{6}$/i.test(pick.color))continue;
    if(used.has(pick.animal)&&!(m===reserved&&pick.animal==="Jaguar"))continue;
    result.set(m.user_id,pick);
    used.add(pick.animal);
  }
  if(reserved&&!result.has(reserved.user_id))result.set(reserved.user_id,{animal:"Jaguar",color:colors[0]});
  for(const m of sorted){
    if(result.has(m.user_id))continue;
    const animal=animals.find(a=>!used.has(a));
    if(!animal)break;
    used.add(animal);
    result.set(m.user_id,{animal,color:colors[animals.indexOf(animal)]});
  }
  return result;
}

function subscribe(refresh:()=>void){
  window.addEventListener("storage",refresh);
  window.addEventListener("xi-symbol",refresh);
  return ()=>{window.removeEventListener("storage",refresh);window.removeEventListener("xi-symbol",refresh)};
}
function useSymbols({league,members,id}:Props){
  const key="xi:preview:symbols:"+league;
  const read=()=>{try{return localStorage.getItem(key)??"{}"}catch{return "{}"}};
  const raw=useSyncExternalStore(subscribe,read,()=>"{}");
  const looks=assignSymbols(members,raw);
  return {key,read,raw,looks,current:looks.get(id??"")};
}
function Icon({animal,color,size=84}:Look&{size?:number}){
  const mask='url('+masks[animal]+') center / contain no-repeat';
  return <i role="img" aria-label={animal} className="xi-animal" style={{width:size,backgroundColor:color,mask,WebkitMask:mask}}/>;
}
export function TeamSymbol(props:Props&{size?:number}){
  const {current}=useSymbols(props);
  return current?<Icon {...current} size={props.size}/>:null;
}

export function TeamSettings(props:Props&{week?:number;demo?:boolean}){
  const {league,members,id,week,demo}=props;
  const {key,raw,read,looks,current}=useSymbols(props);
  const dialog=useRef<HTMLDialogElement>(null);
  const [draft,setDraft]=useState<Look>();
  const [opponent,setOpponent]=useState("");
  const [error,setError]=useState("");
  const [saved,setSaved]=useState(false);
  useEffect(()=>{
    if(!week||!id||!league||demo||!draft)return;
    let active=true;
    void supabase.from("league_matchups").select("home_user_id,away_user_id")
      .eq("league_id",league).eq("gameweek",week).then(({data})=>{
        const match=data?.find(m=>[m.home_user_id,m.away_user_id].includes(id));
        if(active)setOpponent(!match?"":match.home_user_id===id?match.away_user_id:match.home_user_id);
      });
    return ()=>{active=false};
  },[week,id,league,demo,!!draft]);
  const me=members.find(m=>m.user_id===id);
  if(!preview||!me||!current||!id)return null;
  const rival=members.find(m=>m.user_id===opponent)??members.find(m=>m!==me);
  const rivalLook=rival&&looks.get(rival.user_id);
  const choice=draft??current;
  function save(){
    if(!id)return;
    if(read()!==raw){setError("Selections changed. Reopen team settings to try again.");return}
    try{
      localStorage.setItem(key,JSON.stringify({...Object.fromEntries(looks),[id]:choice}));
      window.dispatchEvent(new Event("xi-symbol"));
      dialog.current?.close();
      setSaved(true);
    }catch{setError("Browser storage unavailable. Enable it to save your preview.")}
  }
  return <>
    <button type="button" className="xi-settings" onClick={()=>{setDraft(current);setError("");setSaved(false);dialog.current?.showModal()}}>
      <Icon {...current} size={42}/><span>Team settings<small>{current.animal} · {saved?"Preview saved":"Animal & color"}</small></span><b>Edit</b>
    </button>
    <dialog className="xi-picker" ref={dialog} onClose={()=>setDraft(undefined)} aria-label="Team settings">
      <header><strong>Team settings</strong><button type="button" aria-label="Close" onClick={()=>dialog.current?.close()}>×</button></header>
      <div className="xi-look">
        <div><Icon {...choice} size={66}/>{me.team_name}</div>
        <b>VS</b>
        <div>{rivalLook?<Icon {...rivalLook} size={66}/>:null}{rival?.team_name??"TBD"}</div>
      </div>
      <div className="xi-options">
        <h3>Team color</h3>
        <div className="xi-swatches">{colors.map(color=><button type="button" key={color} aria-label={'Color '+color} aria-pressed={choice.color===color} style={{backgroundColor:color}} onClick={()=>setDraft({...choice,color})}/> )}
        <input type="color" aria-label="Custom color" value={choice.color} onChange={e=>setDraft({...choice,color:e.target.value})}/></div>
        <h3>Animal · {choice.animal}</h3>
        <div className="xi-grid">{animals.map((animal,i)=>{
          const taken=members.find(m=>m!==me&&(looks.get(m.user_id)?.animal===animal||(animal==="Jaguar"&&owner(m))));
          return <button type="button" key={animal} disabled={!!taken} title={taken?.team_name} aria-pressed={animal===choice.animal} onClick={()=>setDraft({...choice,animal})}>
            <Icon animal={animal} color={animal===choice.animal?choice.color:colors[i]} size={36}/>
            {animal}{taken&&<small>{owner(taken)&&animal==="Jaguar"?"Reserved":"Taken"}</small>}
          </button>
        })}</div>
      </div>
      <footer><small role="status">{error||"Preview only · Saved in this browser for this league."}</small>
      <button type="button" disabled={members.some(m=>m!==me&&looks.get(m.user_id)?.animal===choice.animal)} onClick={save}>Save preview</button></footer>
    </dialog>
  </>;
}
