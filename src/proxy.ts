import {NextRequest,NextResponse} from "next/server";
import {preview} from "./lib/preview-policy";
export function proxy(request:NextRequest){
 if(!preview)return NextResponse.next();
 if(request.method==="GET" && ["/api/developer/access","/api/developer/scoring-health","/api/developer/gameweek-status"].includes(request.nextUrl.pathname))return NextResponse.next();
 return NextResponse.json({error:"Read-only staging: admin actions and sync jobs are disabled."},{status:403});
}
export const config={matcher:"/api/:path*"};
