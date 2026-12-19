import {club} from "./ml-pricing";
export type Final={day:string;id:number;home:string;away:string;h:number;a:number};

// Only completed regular-season games on earlier official dates. No
// information from game 1 of today's doubleheader may enter game 2 here.
export function baseballForm(finals:Final[],day:string,home:string,away:string){
  function read(name:string){
    const team=club(name);
    const prior=finals.filter(g=>g.day<day&&g.day.slice(0,4)===day.slice(0,4)&&
      (g.home===name||g.away===name)&&Number.isInteger(g.h)&&Number.isInteger(g.a)&&g.h!==g.a)
      .sort((a,b)=>b.day.localeCompare(a.day)).slice(0,10);
    if(prior.length!==10||new Set(prior.map(g=>g.id)).size!==10||new Set(prior.map(g=>g.day)).size!==10)return null;
    const margin=prior.reduce((s,g)=>s+(club(g.home)===team?g.h-g.a:g.a-g.h),0)/10;
    return {ids:prior.map(g=>g.id),margin,rest:Math.min(4,(Date.parse(day)-Date.parse(prior[0].day))/86400000)};
  }
  const h=read(home),a=read(away);
  return h&&a?{margin:h.margin-a.margin,rest:h.rest-a.rest,homeIds:h.ids,awayIds:a.ids}:null;
}
