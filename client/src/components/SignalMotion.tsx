import {createContext,useContext,useEffect,useLayoutEffect,useRef,useState,type ReactNode} from "react";
import {Pause,Play,Activity} from "lucide-react";
import {changed,highlightDue,motionKey,motionState,segments} from "@/lib/signalMotion";

let paused=false;
try{paused=localStorage.getItem(motionKey)==="1"}catch{/* Storage may be blocked. */}
const reduced=()=>typeof matchMedia!=="undefined"&&matchMedia("(prefers-reduced-motion: reduce)").matches;
function current(){
  return motionState(paused,reduced(),typeof document!=="undefined"&&document.hidden);
}

const MotionContext=createContext<ReturnType<typeof current>>("on");
export function MotionProvider({children}:{children:ReactNode}){
  const [mode,setMode]=useState<ReturnType<typeof current>>(current);
  useLayoutEffect(()=>{
    const media=window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync=()=>{
      const state=current();
      if(state!=="on")document.querySelectorAll(".signal-changed").forEach(el=>el.classList.remove("signal-changed"));
      document.documentElement.dataset.ciqMotion=state;
      setMode(state);
    };
    const storage=(e:StorageEvent)=>{
      if(e.key===motionKey||e.key===null){paused=e.newValue==="1";sync()}
    };
    sync();
    media.addListener(sync);
    document.addEventListener("visibilitychange",sync);
    window.addEventListener("storage",storage);
    window.addEventListener("ciq-motion",sync);
    return ()=>{
      media.removeListener(sync);
      document.removeEventListener("visibilitychange",sync);
      window.removeEventListener("storage",storage);
      window.removeEventListener("ciq-motion",sync);
    };
  },[]);
  return <MotionContext.Provider value={mode}>{children}</MotionContext.Provider>;
}

export function MotionControl({compact=false}:{compact?:boolean}){
  const mode=useContext(MotionContext);
  const system=mode==="reduced";
  const label=system?"Motion off: reduced by device settings":mode==="paused"?"Resume motion":"Pause motion";
  return <button type="button" className={"signal-control"+(compact?" ciq-motion-global":"")} aria-label={label} title={label} disabled={system}
    onClick={()=>{
      paused=!paused;
      try{localStorage.setItem(motionKey,paused?"1":"0")}catch{/* Keep in-memory preference. */}
      window.dispatchEvent(new Event("ciq-motion"));
    }}>
    {system?<Activity size={15}/>:mode==="paused"?<Play size={15}/>:<Pause size={15}/>}
    <span>{system?"Reduced":mode==="paused"?"Resume":"Motion"}</span>
  </button>;
}

export function Reading({id,value,children}:{id:string;value:string;children:ReactNode}){
  const last=useRef<{id:string;value:string}|undefined>(undefined);
  const node=useRef<HTMLSpanElement>(null);
  const lastAt=useRef(-Infinity);
  const mode=useContext(MotionContext);
  useEffect(()=>{
    if(mode!=="on" || last.current?.id!==id || !value){
      node.current?.classList.remove("signal-changed");
    }else if(changed(last.current,id,value)&&current()==="on"&&highlightDue(lastAt.current,performance.now())){
      node.current?.classList.add("signal-changed");
      lastAt.current=performance.now();
    }
    last.current={id,value};
  },[id,value,mode]);
  return <span ref={node} className="signal-reading" onAnimationEnd={e=>e.currentTarget.classList.remove("signal-changed")}>{children}</span>;
}

type Item={label:string;count:number;color:string};
export function SignalStrip({items,title,selected,onChoose,enabled=true}:{
  items:Item[];title:string;selected?:string;onChoose:(label:string)=>void;enabled?:boolean
}){
  const [hover,highlight]=useState("");
  const parts=segments(items);
  const active=parts.find(p=>p.label===(hover||selected));
  const total=parts.reduce((n,p)=>n+p.count,0);
  return <div className="signal-strip" role="group" aria-label={title}>
    <div className="signal-strip-head">
      {selected===undefined?<span>{title}</span>:<button type="button" className="signal-all" aria-pressed={!selected}
        onClick={()=>{highlight("");onChoose("")}}>All decisions · {total}</button>}
      <span>{active?active.label+" · "+(100*active.share).toFixed(1)+"%":selected===undefined?total+" total":"Filter by decision"}</span>
    </div>
    <div className={"signal-track"+(total&&enabled?" signal-sweep":"")} aria-hidden="true">
      {parts.map(p=><span key={p.label} style={{width:100*p.share+"%",background:p.color,
        opacity:active&&active!==p?0.38:1}}/>)}
    </div>
    <div className="signal-options">
      {parts.map(p=><button type="button" key={p.label} aria-pressed={selected===undefined?undefined:p.label===selected}
        onMouseEnter={()=>highlight(p.label)} onMouseLeave={()=>highlight("")}
        onFocus={()=>highlight(p.label)} onBlur={()=>highlight("")}
        onClick={()=>onChoose(p.label)} style={{borderColor:active===p?p.color:undefined,"--signal-tone":p.color} as React.CSSProperties}>
        <span><i style={{background:p.color}}/>{p.label}</span><b>{p.count}</b>
      </button>)}
    </div>
  </div>;
}
