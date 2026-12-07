import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Request, Response } from "express";

test("missing signing key fails closed; configured key allows sign-in", async () => {
  const saved = process.env.JWT_SECRET;
  const payload = { userId: 17, email: "tester@example.invalid", tier: null, isOwner: false };
  try {
    process.env.JWT_SECRET = randomBytes(32).toString("hex");
    const configured = await import("./auth.ts?configured" as string);
    const token = configured.signJWT(payload);
    assert.equal(configured.verifyJWT(token)?.userId, payload.userId);
    let continued = false;
    configured.requireSigningKey({} as Request, {} as Response, () => { continued = true; });
    assert.equal(continued, true);

    delete process.env.JWT_SECRET;
    const disabled = await import("./auth.ts?disabled" as string);
    assert.equal(disabled.verifyJWT(token), null);
    assert.throws(() => disabled.signJWT(payload), /temporarily unavailable/);
    let status: number | undefined, body: unknown;
    const res = { status(code: number) { status = code; return this; }, json(value: unknown) { body = value; } };
    disabled.requireSigningKey({}, res, () => assert.fail("must not reach account handler"));
    assert.equal(status, 503);
    assert.deepEqual(body, { error: "Sign-in temporarily unavailable" });
  } finally {
    if (saved === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = saved;
  }
});

test("optional provider performs no request without a key", async (t) => {
  const saved = process.env.ODDSPAPI_KEY;
  try {
    delete process.env.ODDSPAPI_KEY;
    const provider = await import("./sharp_money");
    const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected request"); });
    assert.equal(await provider.fetchOddsPapiData("NBA", "Home", "Away"), null);
    assert.equal(fetch.mock.callCount(), 0);
  } finally {
    if (saved === undefined) delete process.env.ODDSPAPI_KEY; else process.env.ODDSPAPI_KEY = saved;
  }
});

test("source and shipped bundle have no literal fallback for either setting", () => {
  for (const file of ["server/auth.ts", "server/sharp_money.ts", "dist/index.cjs"]) {
    const code = readFileSync(file, "utf8");
    const literalFallback = /process\.env\.(?:JWT_SECRET|ODDSPAPI_KEY)\s*(?:\|\||\?\?)\s*["'`][^"'`]+["'`]/;
    assert.equal(literalFallback.test(code), false, "Literal fallback detected in " + file);
  }
});
