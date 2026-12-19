// Shared pricing primitives. Keep the historical replay independent of
// server startup, database migrations, credentials and live odds calls.
export const minute = 60000;
export const iso = (n:number)=>new Date(n).toISOString();
export const validPrice = (a:unknown):a is number=> typeof a==="number" && Number.isInteger(a) && Math.abs(a)>=100;
export const decimal = (a:number)=>a>0 ? 1+a/100 : 1-100/a;
export const hurdle=0.02;
export function priceCheck(price:number|null, p:number|null) {
  const ok = p!==null && Number.isFinite(p) && p>0 && p<1;
  const limit=ok && p>.51 ? -Math.floor(100*p/(1+hurdle-p)+1e-9) : null;
  const required=validPrice(price)?1/decimal(price):null;
  const ev=ok && required!==null?p/required-1:null;
  return {required,limit,ev,clears:ev!==null && ev+1e-12>=hurdle};
}
// No fuzzy nickname-only joins. Duplicate fixtures with changed start times stay separate.
export function club(s:string) {
  return s.toLowerCase().replace(/^la (clippers|lakers|chargers|rams)$/,"los angeles $1")
    .replace(/^ny (giants|jets|knicks)$/,"new york $1").replace(/[^a-z0-9]/g,"");
}
