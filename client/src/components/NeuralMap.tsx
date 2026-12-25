import {memo,useState} from "react";
import {Activity, FlaskConical, History, ScanEye} from "lucide-react";

export const regions=[
  {name:"Markets",unit:"games",ink:"#54ebcf",icon:Activity},
  {name:"Decisions",unit:"picks",ink:"#ffbc72",icon:ScanEye},
  {name:"Research",unit:"rules",ink:"#ab9aff",icon:FlaskConical},
  {name:"Memory",unit:"records",ink:"#73caff",icon:History},
];
// Anatomy is decorative. Only the counters represent observations.
const shape="M -5 13 C -16 -1 -39 1 -51 14 Q -78 12 -88 37 Q -112 46 -115 74 Q -133 90 -126 118 Q -145 145 -127 170 Q -133 200 -110 214 Q -106 241 -80 245 Q -61 267 -42 255 Q -14 265 -5 244 C -1 195 -9 166 -4 137 C -10 100 0 60 -5 13 Z";
const folds=[
  "M-51 14 Q-66 37 -45 45 T-35 79 Q-63 92 -69 65 T-99 55",
  "M-88 37 Q-68 29 -64 48 M-115 74 Q-96 58 -85 80 T-58 100 Q-30 106 -24 128",
  "M-4 52 Q-29 50 -28 31 M-5 92 Q-26 93 -18 66",
  "M-126 118 Q-106 94 -83 117 Q-70 128 -54 119 M-128 154 Q-112 142 -109 121",
  "M-98 181 C-116 154 -80 131 -63 146 S-22 154 -4 137",
  "M-127 170 Q-127 194 -91 198 T-77 225 M-110 214 Q-90 213 -96 232",
  "M-5 181 C-20 164 -56 168 -63 182 S-45 204 -60 219 Q-73 245 -42 255",
  "M-5 211 Q-24 215 -32 192 M-5 244 Q-28 248 -33 224",
];
function geometry(){
  let seed=816;
  const rand=()=>((seed=seed*16807%2147483647)/2147483647);
  const points=Array.from({length:185},()=>({x:-rand()*140,y:rand()*266}));
  return points.map(({x,y},i)=><g key={i}>
    {points.slice(0,i).filter(p=>Math.hypot(p.x-x,p.y-y)<23).slice(0,4).map((p,k)=>
      <line key={k} x1={x} y1={y} x2={p.x} y2={p.y} stroke="currentColor" strokeWidth=".65" opacity=".38"/>)}
    <circle cx={x} cy={y} r={i%11===0?2:0.85} fill="currentColor" opacity=".82"/>
  </g>);
}
const mesh=geometry();
const Cortex=memo(({active,choose,mask}:{active:number;choose:(i:number)=>void;mask:number})=><svg viewBox="0 0 460 334" aria-hidden="true" className="ciq-cortex">
  <defs>
    <clipPath id="ciq-lobe"><path d={shape}/></clipPath>
    {regions.map(({ink},i)=><radialGradient key={i} id={"ciq-pulse"+i}><stop stopColor="white" stopOpacity=".95"/><stop offset=".18" stopColor={ink} stopOpacity=".8"/><stop offset="1" stopColor={ink} stopOpacity="0"/></radialGradient>)}
    {[0,1].map(i=><linearGradient key={i} id={"ciq-side"+i} x1="0" y1="0" x2="0" y2="1">
      <stop stopColor={regions[i].ink}/><stop offset="1" stopColor={regions[i+2].ink}/>
    </linearGradient>)}
  </defs>
  {[104,144,155].map(r=><circle key={r} cx="230" cy="167" r={r} fill="none" stroke="#91b9d6" opacity=".16" strokeDasharray={r===155?"1 6":"none"}/>)}
  {[0,1].map(i=><g key={i} transform={"translate(230 35) scale("+(i?-1:1)+" 1)"} color={regions[i].ink}>
    <path d={shape} stroke={"url(#ciq-side"+i+")"} strokeWidth="1.5" fill={"url(#ciq-side"+i+")"} fillOpacity=".09"/>
    <g clipPath="url(#ciq-lobe)">
      <g style={{color:regions[i+2].ink}}>{mesh}</g>
      {folds.map((d,j)=><g key={j} fill="none" strokeLinecap="round">
        <path d={d} stroke="#081931" strokeWidth="6"/>
        <path d={d} stroke={regions[i+(j>3?2:0)].ink} opacity=".73" strokeWidth="1.5"/>
      </g>)}
    </g>
  </g>)}
  {regions.map(({ink},i)=>{
    const x=i%2?303:157,y=i<2?111:222;
    const lit=!!(mask&(1<<i));
    const route="M230 167 Q"+x+" 167 "+x+" "+y+" L"+(i%2?362:98)+" "+(i<2?64:270)+" H"+(i%2?430:30);
    return <g key={i} color={ink} opacity={active===i?1:.6}>
      <path d={route} stroke={ink} fill="none" strokeDasharray="4 4" opacity=".65" className={lit&&i===active?"ciq-flow":""}/>
      {lit&&<g className="signal-path" style={{animationDelay:-1.25*i+"s"}}>
        <path d={route} pathLength="100" stroke={ink} strokeWidth="7" opacity=".35" fill="none"/>
        <path d={route} pathLength="100" stroke="white" strokeWidth="2" fill="none"/>
      </g>}
      {lit&&<circle className="signal-halo" style={{animationDelay:-1.25*i+"s"}} cx={x} cy={y} r="15" stroke={ink} fill="none"/>}
      <circle cx={x} cy={y} r={active===i?44:17} fill={"url(#ciq-pulse"+i+")"}/>
      <circle cx={x} cy={y} r="10" stroke={ink} fill="none"/>
      <circle cx={x} cy={y} r="4" fill="white"/>
      <circle cx={x} cy={y} r="32" fill="transparent" style={{cursor:"pointer"}} onClick={()=>choose(i)}>
        <title>{regions[i].name}</title>
      </circle>
    </g>;
  })}
</svg>);
export function NeuralMap({active,counts,choose,fresh}:{active:number;counts:(number|null)[];choose:(i:number)=>void;fresh:boolean[]}){
  const [peek,preview]=useState<number|null>(null);
  const mask=fresh.reduce((bits,on,i)=>bits|(on?1<<i:0),0);
  return <div className="ciq-neural" role="group" aria-label="Explore the Brain">
    <Cortex active={peek??active} choose={choose} mask={mask}/>
    {regions.map(({name,icon:Icon,ink,unit},i)=><button key={name} aria-pressed={active===i}
      onMouseEnter={()=>preview(i)} onMouseLeave={()=>preview(null)} onFocus={()=>preview(i)} onBlur={()=>preview(null)}
      style={{color:ink}} onClick={()=>{preview(null);choose(i)}} className={"ciq-zone z"+i}>
      <Icon size={18}/><strong>{name}</strong>
      <span>{counts[i]==null?"No reading":counts[i]+" "+(counts[i]===1?unit.slice(0,-1):unit)}</span>
    </button>)}
  </div>;
}
