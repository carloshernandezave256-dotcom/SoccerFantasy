import {expect,it} from "vitest";
import {mayRead} from "./preview-policy";
const allow=(path:string,method="POST")=>mayRead(new URL(path,"https://example.invalid"),method);
it("permits login, score reads and league standings",()=>{
 expect(allow("/auth/v1/token?grant_type=password")).toBe(true);
 expect(allow("/rest/v1/league_player_scores","GET")).toBe(true);
 expect(allow("/rest/v1/rpc/league_standings")).toBe(true);
});
it("blocks league changes, storage writes and unknown RPCs in staging",()=>{
 for(const rpc of ["save_lineup","submit_waiver_claim","create_trade_offer","delete_league","unknown"]){
  expect(allow("/rest/v1/rpc/"+rpc)).toBe(false);
  expect(allow("/rest/v1/rpc/"+rpc,"GET")).toBe(false);
 }
 for(const verb of ["PUT","POST","PATCH","DELETE"])expect(allow("/rest/v1/lineup_players",verb)).toBe(false);
 expect(allow("/auth/v1/user","PUT")).toBe(false);
 expect(allow("/storage/v1/object/avatars/test")).toBe(false);
});
