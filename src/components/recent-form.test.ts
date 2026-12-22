import {expect,it} from "vitest";
import {lastFive} from "./recent-form";

it("keeps five completed fixtures by kickoff, including zero and negative points",()=>{
  const rows=["FT","PEN","FT","AET","final","FT","PST","LIVE","NS"].map((status,i)=>({
    fixture_id:i,kickoff:new Date(2026,10,i+1).toISOString(),status,points:i-2,
    home_team:"A",away_team:"B",rating:null,minutes:90,home_score:0,away_score:0,
  }));
  expect(lastFive(rows.reverse()).map(m=>m.points)).toEqual([-1,0,1,2,3]);
  expect(lastFive(rows.slice(0,4)).map(m=>m.fixture_id)).toEqual([5]);
});
