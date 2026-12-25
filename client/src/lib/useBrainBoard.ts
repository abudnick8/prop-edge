import {useEffect,useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {apiRequest} from "./queryClient";
import {decideBoard,type Publication} from "./brainDecision";
import {useChecks} from "../components/LiveRules";
import type {SavedLog,ScoreFeed} from "./gameDay";

export const boardPaths=["/api/best-bets/board","/api/best-bets/live-rules","/api/best-bets/log?days=7","/api/live-scores"];
function useReading<T>(path:string,valid:(value:T)=>boolean){
  return useQuery<T>({queryKey:[path],staleTime:30000,refetchInterval:60000,retry:1,
    queryFn:async()=>{
      const value=await (await apiRequest("GET",path)).json();
      if(!value||!valid(value))throw Error("Invalid board input");
      return value;
    }});
}

export function useBrainBoard(){
  const board=useReading<Publication>(boardPaths[0],v=>Array.isArray(v.bets));
  const paper=useChecks();
  const log=useReading<SavedLog>(boardPaths[2],v=>Array.isArray(v.rows));
  const scores=useReading<ScoreFeed>(boardPaths[3],v=>!!v.sports);
  const [,tick]=useState(0);
  const now=Date.now();
  useEffect(()=>{
    const update=()=>tick(n=>n+1);
    const times=[...(board.data?.bets??[]).map(b=>Date.parse(b.gameTime??"")),
      ...(paper.data?.games??[]).map((c:{start:string})=>Date.parse(c.start)),
      Date.parse(board.data?.asOf??"")+180001,Date.parse(paper.data?.at??"")+180001];
    const next=Math.min(now+10000,...times.filter(t=>t>now));
    const timer=window.setTimeout(update,Math.max(1,next-Date.now()));
    document.addEventListener("visibilitychange",update);
    return ()=>{window.clearTimeout(timer);document.removeEventListener("visibilitychange",update)};
  },[now,board.data,paper.data]);
  const result=decideBoard(board.data,log.data,scores.data,paper.data,now,
    board.isError||scores.isError||log.isError,paper.isError);
  return {...result,board,paper,log,scores,now,isLoading:board.isLoading||log.isLoading||scores.isLoading};
}
