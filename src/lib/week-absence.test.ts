import {it,expect} from "vitest";
import {weekAbsence} from "./player-fixtures";

it("distinguishes a blank schedule from missing data and an upcoming game",()=>{
  expect(weekAbsence(null,false)).toBeNull();
  expect(weekAbsence(null,true)).toBe("No match");
  expect(weekAbsence({status:"NS"},true)).toBeNull();
  expect(weekAbsence({status:"PST"},true)).toBe("No match");
});
it("only confirms a nonappearance with final data, never from zero points alone",()=>{
  const row={minutes:0,stats_received:true,fantasy_points:0,status:"final"};
  const fixture={status:"FT"};
  expect(weekAbsence(fixture,true,row)).toBe("Did not play");
  expect(weekAbsence(fixture,true,{...row,minutes:45})).toBeNull();
  expect(weekAbsence(fixture,true,{...row,stats_received:false})).toBeNull();
  expect(weekAbsence({status:"1H"},true,{...row,status:"live"})).toBeNull();
});
