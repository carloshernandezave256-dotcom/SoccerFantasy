import masks from "./animal-masks.json";

// Ctrl + Alt + De Ligt, in draft order. Match by slot, never standings rank.
const leagueId="9dec3905-0882-46a8-a5a5-d87c79c3ac9c";
export const identities=[
  ["Elephant","Turquoise","#35e2c6"],
  ["Lion","Gold","#ffcf32"],
  ["Eagle","Violet","#bf95ff"],
  ["Wolf","Royal blue","#6198ff"],
  ["Owl","White","#ffffff"],
  ["Tiger","Orange","#ff882e"],
  ["Bear","Copper","#d69a68"],
  ["Bull","Red","#ff484f"],
  ["Fox","Pink","#ff78c7"],
  ["Jaguar","Lime","#bdff43"],
] as const;
export function Animal({slot,size=84}:{slot:number;size?:number}){
  const look=identities[slot-1];
  if(!look)return null;
  const [animal,color,backgroundColor]=look;
  const mask='url('+masks[animal]+') center / contain no-repeat';
  return <i role="img" aria-label={color+" "+(animal==="Bear"?"Grizzly":animal)} className="xi-animal" style={{width:size,backgroundColor,mask,WebkitMask:mask}}/>;
}
type Member={user_id:string;draft_slot:number};
export function TeamSymbol({league,members,id,size}:{league:string;members:Member[];id?:string|null;size?:number}){
  const index=members.findIndex(m=>m.user_id===id);
  if(index<0)return null;
  const slot=members[index].draft_slot||index+1;
  return <Animal slot={league===leagueId?slot:(slot-1)%identities.length+1} size={size}/>;
}
