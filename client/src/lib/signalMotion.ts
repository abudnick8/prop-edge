export const motionKey="ciq:motion-paused";
export function readingValue(value:unknown){
  if(typeof value!=="number" && (typeof value!=="string" || !value.trim())) return "";
  return Number.isFinite(Number(value)) ? String(Number(value)) : "";
}

export function highlightDue(lastAt:number,now:number){
  return now-lastAt>=6000;
}
// The animated accent is the only keyed element. Filters never restart it.
export const motionPath=(route:string)=>route.split("?")[0]||"/";
export function motionState(paused:boolean,reduced:boolean,hidden:boolean){
  return reduced?"reduced":paused?"paused":hidden?"hidden":"on";
}

export function segments(items:{label:string;count:number;color:string}[]){
  const total=items.reduce((sum,item)=>sum+item.count,0);
  return items.map(item=>({...item,share:total?item.count/total:0}));
}

// Only spotlight a transition between two readings for the same subject.
export function changed(before:{id:string;value:string}|undefined,id:string,value:string){
  return !!before&&before.id===id&&!!value&&!!before.value&&value!==before.value;
}
