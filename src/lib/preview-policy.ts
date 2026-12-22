// Only a branch preview, never a production build.
export const preview = process.env.NEXT_PUBLIC_XI_REVIEW === "1";
const reads = new Set([
  "my_leagues","my_legal_disclosure_status","my_beta_access_status","my_profile",
  "draft_order","draft_lobby_status","league_calendar_competition","league_settings",
  "league_standings","lineup_lock_state","lineup_player_lock_state","player_season_history","player_form_history",
  "player_season_totals","transaction_window","unread_trade_count","waiver_priority",
]);
export function mayRead(url:URL, method:string) {
  const path=url.pathname;
  if (path.startsWith("/rest/v1/rpc/")) return reads.has(path.slice(13)) && ["GET","HEAD","POST"].includes(method);
  if (method==="GET"||method==="HEAD") return true;
  return method==="POST" && (path==="/auth/v1/logout" || (path==="/auth/v1/token" && ["password","refresh_token"].includes(url.searchParams.get("grant_type")??"")));
}
export const previewFetch: typeof fetch = async (input,init)=>{
  const request=new Request(input,init);
  if(mayRead(new URL(request.url),request.method)) return fetch(request);
  const message="Read-only staging: this change was not sent to your league.";
  return Response.json({message,error:message,code:"STAGING"},{status:403});
};
