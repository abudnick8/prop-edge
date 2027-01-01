export type Action = "WAITING" | "LOCKED" | "PASS" | "LEAN" | "WATCH";
export type Side = "away" | "home" | "over" | "under";
export type Market = "moneyline" | "spread" | "total" | "prop";
export type Game = {fixture:string; sport:string; away:string; home:string; start:string};
export type ScanResult = "win"|"loss"|"push"|"void"|"live"|"pending"|"ungraded";
export type ScanRow = Game & import("./matchup").MatchupEvidence & {
  outcome?:ScanResult; final?:{away:number;home:number}; actual?:number;
  id:string; market:Market; side:Side; prop:string; line:number|null; price:number|null;
  model:number|null; money:number|null; tickets:number|null; open:number|null; conflict:boolean;
  sources:string[]; action:Action; reason:string; required:number|null; ev:number|null;
};
export type Feed = {name:string; state:"ok"|"failed"|"disabled"; count:number};
export type Learning = {sport:string; saved:number; passed:number; won:number; lost:number; push:number; units:number; revisions:number;
  pass_won:number;pass_lost:number;pass_push:number;pass_units:number};
export type Coverage = {
  at:string|null; stale:boolean; partial:boolean; feeds:Feed[]; unmatched:Record<string,number>;
  rows:ScanRow[]; learning:Learning[]|null;
};
