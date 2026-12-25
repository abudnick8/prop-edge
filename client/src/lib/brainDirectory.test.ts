import test from "node:test";
import assert from "node:assert/strict";
import {available,searchModules} from "./brainDirectory";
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
