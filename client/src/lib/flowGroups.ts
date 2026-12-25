import {previewAction} from "./brainDecision";
import type {Entry} from "./betSections";

export const actions=["BET","SWITCH","WATCH ONLY","PASS"] as const;
export type Action=typeof actions[number];
export function flowGroups(rows:Entry[]){
  const groups:Record<Action,(Entry & {bet:NonNullable<Entry["bet"]>})[]>={"BET":[],"SWITCH":[],"WATCH ONLY":[],"PASS":[]};
  for(const row of rows){
    const action=previewAction(row);
    if(row.bet&&action!=="PAPER ONLY")groups[action].push({...row,bet:row.bet});
  }
  return {groups,all:actions.flatMap(k=>groups[k])};
}
