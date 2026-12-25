import {resultLabel} from "@/lib/lockedResult";

const colors={
  WIN:["#076044","#d7f8e8"], LOSS:["#99242e","#ffe7e9"],
  PUSH:["#794a09","#fff0c9"], VOID:["#564087","#eee9fc"],
  LIVE:["#104f92","#dcebff"], PENDING:["#475569","#edf1f7"], UNGRADED:["#475569","#edf1f7"]
};
export function LockedResult({result,phase,lock=true,count}:{result?:string;phase?:string;lock?:boolean;count?:number}){
  const label=resultLabel(result,phase);
  const [color,background]=colors[label];
  return <span style={{display:"inline-flex",gap:4,flexWrap:"wrap",alignItems:"center",fontSize:11,
    lineHeight:"16px",letterSpacing:".035em",fontWeight:850,verticalAlign:"middle"}}>
    {lock&&<span style={{color:"#465266",background:"#edf1f7",padding:"2px 6px",borderRadius:5}}>LOCKED</span>}
    <span data-outcome={label} style={{color,background,padding:"2px 6px",borderRadius:5}}>
      {count!=null?count+" ":""}{label}{count&&count>1?(label==="LOSS"?"ES":label==="WIN"?"S":label==="PUSH"?"ES":""):""}
    </span>
  </span>;
}
