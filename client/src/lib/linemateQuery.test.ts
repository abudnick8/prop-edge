import { test } from "node:test";
import assert from "node:assert/strict";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { linemateQuery, selectLinematePicks } from "./linemateQuery";

for (const sport of ["nba", "mlb"]) {
  for (const first of ["Props", "Top Plays"]) {
    test(`${sport}: ${first} first, then switch pages without changing the shared response`, async () => {
      const client = new QueryClient();
      const data = { picks: { SAFE: [1], RISKY: [2], "100_CLUB": [3] }, markets: [4] };
      let calls = 0;
      const query = { ...linemateQuery(sport), queryFn: async () => { calls++; return data; } };
      const props = new QueryObserver(client, query);
      const top = new QueryObserver(client, { ...query, select: selectLinematePicks });
      await (first === "Props" ? props.refetch() : top.refetch());
      const offProps = props.subscribe(() => {});
      const offTop = top.subscribe(() => {});
      assert.deepEqual(top.getCurrentResult().data, [1, 2, 3, 4]);
      assert.deepEqual(props.getCurrentResult().data, data);
      assert.deepEqual(client.getQueryData(query.queryKey), data);
      assert.equal(calls, 1);
      offProps();
      offTop();
      client.clear();
    });
  }
}

test("missing or non-list groups do not break Top Plays", () => {
  assert.deepEqual(selectLinematePicks(null), []);
  assert.deepEqual(selectLinematePicks({ picks: { SAFE: {}, RISKY: [2] }, markets: "offline" }), [2]);
});
