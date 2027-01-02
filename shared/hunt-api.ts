export type HuntMetrics={
  bets:number;w:number;l:number;p:number;winPct:number|null;returnPct:number|null;pf:number|null;
  maxDrawdown:number;drawdownPct:number;averageClv:number|null;units:number;
};
export type HuntEvidenceSample={bets:number;w:number;l:number;pf:number|null;maxDrawdown:number;returnPct:number};
export type HuntEvidence={source:string;range:string;research:HuntEvidenceSample;hidden:HuntEvidenceSample;
  attempts:number;gates:{name:string;pass:boolean}[]};
export type HuntBacktest={rule:string;live:boolean;seasons:string;w:number;l:number;needed:number;units:number;worseUnits:number;
  result:"Passed"|"Did not pass"|"Failed"|"Lost money"};
export type HuntIdeaView={
  id:string;version:number;name:string;sport:string;description:string;stage:string;ruleText:string;reason:string;
  premortem:{savedAt:string;likelyLoss:string;worstLoss:string;warnings:{text:string;quickCheck?:string;rejectIf?:string;assessment?:string}[]};
  evidenceLine?:string;
  backtests?:HuntBacktest[];
  evidence:HuntEvidence|null;saved:HuntMetrics;worse:HuntMetrics;riskPct:number;account:number;blocked:number;
  canApprove:boolean;canFund:boolean;approved:boolean;canRaise:boolean;nextRiskPct:number|null;
  entries:{id:string;play:string;start:string;result:string|null;tier:"Tracking";stake:0;clvNote?:string}[];
};
export type HuntSurprise={day:string;type:string;expected:string;actual:string;evidence:string};
export type HuntBracket={startDay:string;day:number;round:string;matches:{
  left:string|null;right:string|null;winner:string|null;round:string;leftScore:number|null;rightScore:number|null
}[];finalists:string[]};
export type HuntReport={
  stopped:boolean;hardStop:boolean;funnel:Record<string,number>;ideas:HuntIdeaView[];
  canStart:boolean;bracket:HuntBracket|null;surprises:HuntSurprise[];patterns:{type:string;count:number}[];
  morning:{surprises:HuntSurprise[];news:string[];paused:string[];decisions:string[]};
  rejectedFamilies:string[];invalid:string[];
};
