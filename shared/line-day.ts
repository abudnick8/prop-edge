const central=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"});
export function lineDay(now:number,offset=0){
  const date=central.format(now);
  return offset===0?date:new Date(Date.parse(date+"T12:00:00Z")+offset*86400000).toISOString().slice(0,10);
}
export function lineDates(target:string){
  const noon=Date.parse(target+"T12:00:00Z");
  return [-1,0,1].map(n=>new Date(noon+n*86400000).toISOString().slice(0,10).replace(/-/g,""));
}
export function sameLineDay(timestamp:number,now=Date.now()){
  return lineDay(timestamp)===lineDay(now);
}
