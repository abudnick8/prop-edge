// Only compare a forecast to the payable odds for that exact side and line.
export const validPrice=(a:unknown):a is number=>typeof a==="number"&&Number.isInteger(a)&&Math.abs(a)>=100;
export const decimal=(a:number)=>a>0?1+a/100:1-100/a;
export const hurdle=.02;
export function priceCheck(price:number|null,p:number|null){
  const ok=p!==null&&Number.isFinite(p)&&p>0&&p<1;
  const limit=ok&&p>.51?-Math.floor(100*p/(1+hurdle-p)+1e-9):null;
  const required=validPrice(price)?1/decimal(price):null;
  const ev=ok&&required!==null?p/required-1:null;
  return {required,limit,ev,clears:ev!==null&&ev+1e-12>=hurdle};
}

// Net sportsbook return per unit staked, including the returned stake.
export const saleBuffer=.02;
export function offerToExit(net:number,verified:boolean,value:number|null,price:number){
  return verified&&validPrice(price)&&Number.isFinite(net)&&net<=decimal(price)&&
    value!=null&&Number.isFinite(value)&&value>0&&net>value+saleBuffer+1e-12?"SELL":"HOLD";
}
