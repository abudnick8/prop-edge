import test from "node:test";
import assert from "node:assert/strict";
import {available,directory,normalizeFlags,searchModules,workspaceHref} from "./brainDirectory";
test("owner modules stay out of public search",()=>{
  assert.equal(available({},false).some(m=>m.owner),false);
  assert.equal(searchModules(available({},true),"smart money").length,1);
});
test("both flag formats, loading and kill switches guard MLB reads",()=>{
  const bts={key:"bts",enabled:true,kill_switch:true};
  for(const flags of [null,{bts},[bts],[{...bts,enabled:false,kill_switch:false}]]){
    assert.equal(available(flags,false).some(m=>m.lab),false);
  }
  assert.equal(searchModules(available({bts:{...bts,kill_switch:false}},false),"money ball")[0].lab,"moneyball");
});
test("workspace paths cover all tools and only baseball labs share a page",()=>{
  const paths=directory.map(workspaceHref);
  assert.ok(paths.every(path=>/^\/brain\/tool\/[a-z-]+$/.test(path)));
  for(const slug of ["results","parlay","smart-money","draftlab","pick-of-week","line-movement","best-bets","bts"]){
    assert.ok(paths.includes("/brain/tool/"+slug));
  }
  assert.deepEqual(paths.filter((path,i)=>paths.indexOf(path)!==i),Array(3).fill("/brain/tool/bts"));
});
test("owner and flag restrictions apply to all workspace slugs",()=>{
  const visible=available({markets:{enabled:true,kill_switch:true},lotto:{enabled:false,kill_switch:false}},false);
  for(const slug of ["markets","top-traders","lotto","smart-money","book","insights"]){
    assert.ok(!visible.some(tool=>tool.slug===slug));
  }
  assert.equal(available({},true).filter(tool=>tool.owner).length,3);
  assert.equal(normalizeFlags(JSON.parse('{"error":"unavailable"}')),null);
});
