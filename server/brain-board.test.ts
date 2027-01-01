import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import { createBoardBrain } from "./brain-board";
import { registerOfficialBoard } from "./official-board";
import type { EvidenceStore } from "./pick-evidence";

test("Brain cache retains actual read times and expires reference feeds at their exact TTL", async t => {
  let time = 0;
  let fail = false;
  let tracks = 0;
  t.mock.method(globalThis, "fetch", async (url: string) =>
    fail && url.includes("fade-public") ? new Response(null, { status: 502 }) : Response.json({ time }));
  const read = createBoardBrain(() => ++tracks, () => time);
  const first = await read();
  assert.equal(first.data.track, 1);
  assert.ok(first.inputs.every(i => !i.cached));
  time = 299_999;
  const next = await read();
  assert.equal(next.data.track, 2);
  assert.deepEqual(next.inputs.filter(i => i.cached).map(i => i.key), ["fade","btsStreak","btsAnalytics","propsGraded"]);
  for (const i of next.inputs) assert.equal(Date.parse(i.readAt), i.cached ? 0 : time);
  time = 300_000;
  fail = true;
  await assert.rejects(read(), /fade returned 502/);
  assert.equal(tracks, 2);
  fail = false;
  assert.equal((await read()).inputs.find(i => i.key === "fade")?.cached, false);
  time = 900_000;
  assert.deepEqual((await read()).inputs.filter(i => i.cached).map(i => i.key), ["btsAnalytics","propsGraded"]);
  time = 1_800_000;
  assert.ok((await read()).inputs.every(i => !i.cached));
});

test("public board publishes only safe metadata from a complete Brain read", async t => {
  const app = express();
  const request = globalThis.fetch;
  let failed = true;
  t.mock.method(globalThis, "fetch", async (url: string) =>
    url.endsWith("/matchup/board")?new Response(null,{status:503}):
      failed ? new Response(null, { status: 500 }) : Response.json(url.includes("movement?") ? [] : { private: "hidden" }));
  const stop = registerOfficialBoard(app, { range: async () => [] } as unknown as EvidenceStore,
    () => ({ private: "hidden" }), () => {});
  const server = app.listen(0, "127.0.0.1");
  t.after(() => { stop(); server.closeAllConnections(); server.close(); });
  await new Promise<void>(resolve => server.once("listening", resolve));
  const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/api/best-bets/board";
  assert.equal((await request(url)).status, 503);
  failed = false;
  const result = await request(url);
  assert.equal(result.status, 200);
  const board = await result.json();
  assert.deepEqual(board.inputs.map((i: { key: string }) => i.key),
    ["fade","lm","pow","props","bts","btsStreak","btsAnalytics","propsGraded","matchup","track"]);
  for (const i of board.inputs) {
    assert.deepEqual(Object.keys(i).sort(), ["cached","key","label","readAt"]);
    assert.ok(i.label && Date.parse(i.readAt) <= Date.parse(board.asOf));
  }
  assert.doesNotMatch(JSON.stringify(board), /hidden/);
});

test("optional matchup outage does not prevent a full official input read",async t=>{
  t.mock.method(globalThis,"fetch",async (url:string)=>url.endsWith("/matchup/board")?
    new Response(null,{status:503}):Response.json([]));
  const result=await createBoardBrain(()=>({}))();
  assert.deepEqual((result.data as any).matchup.leagues,{});
  assert.ok(result.inputs.find(i=>i.key==="matchup"));
});
