export function pickLine(side:unknown,line:unknown,market:string){
  if(typeof side!=="string"||!/^(over|under)$/i.test(side)||
    typeof line!=="number"||!Number.isFinite(line)||!market.trim())return null;
  const stat=market.replace(/\s+O\/U$/i,"").replace(/_/g," ");
  const names:Record<string,string>={"Rush Yds":"Rushing yards","Rec Yds":"Receiving yards","Pass Yds":"Passing yards"};
  return {headline:side.toUpperCase()+" "+line,market:names[stat]??stat};
}
export function pickGap(model:number,book:number){
  if(![model,book].every(x=>Number.isFinite(x)&&x>=0&&x<=100))return null;
  const gap=Math.round((model-book)*10)/10;
  return (gap>0?"+":"")+gap+" pts";
}
