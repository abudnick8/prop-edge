// Shared pricing primitives. Keep the historical replay independent of
// server startup, database migrations, credentials and live odds calls.
export const minute = 60000;
export const iso = (n:number)=>new Date(n).toISOString();
export {validPrice,decimal,hurdle,priceCheck} from "../shared/ticket-guidance";
// Exact fixture keys never change. Verified cross-feed aliases are separate.
export function club(s:string) {
  return s.toLowerCase().replace(/^la (clippers|lakers|chargers|rams)$/,"los angeles $1")
    .replace(/^ny (giants|jets|knicks)$/,"new york $1").replace(/[^a-z0-9]/g,"");
}
