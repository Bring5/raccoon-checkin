import test from "node:test";
import assert from "node:assert/strict";
import { classifyClaimCode, dailyClaimState, RaccoonApi } from "../lib/api.mjs";

test("classifyClaimCode 映射官方错误码", () => {
  assert.deepEqual(classifyClaimCode({ code: 0 }), { kind: "claimed", retry: false });
  assert.deepEqual(classifyClaimCode({ code: 1000201 }), {
    kind: "captcha_invalid",
    retry: true,
  });
  assert.deepEqual(classifyClaimCode({ code: 1000202 }), {
    kind: "captcha_unavailable",
    retry: false,
  });
  assert.deepEqual(classifyClaimCode({ code: 1000203 }), {
    kind: "claim_expired",
    retry: false,
  });
  assert.deepEqual(classifyClaimCode({ code: 1000204 }), {
    kind: "already_claimed",
    retry: false,
  });
  assert.deepEqual(classifyClaimCode({ code: 1000205 }), {
    kind: "processing",
    retry: true,
  });
  assert.deepEqual(classifyClaimCode({ code: 1000206 }), {
    kind: "claim_failed",
    retry: true,
  });
  assert.deepEqual(classifyClaimCode({ code: 1000207 }), {
    kind: "claim_expired",
    retry: false,
  });
  assert.deepEqual(classifyClaimCode({ code: 999999 }), { kind: "unknown", retry: false });
});

test("dailyClaimState 读取 daily_point_claim", () => {
  const state = dailyClaimState({
    daily_point_claim: {
      enabled: true,
      status: "claimable",
      points: 300,
      business_date_timestamp: 1796000000000,
    },
  });
  assert.deepEqual(state, {
    enabled: true,
    status: "claimable",
    points: 300,
    businessDateTimestamp: 1796000000000,
  });
  assert.equal(dailyClaimState({}).status, "unknown");
});

test("settingInfo 带 Bearer 与可选组织头", async () => {
  const calls = [];
  const api = new RaccoonApi({
    token: "abc",
    orgCode: "org-1",
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ code: 0, data: { available_points: 1200 } }),
      };
    },
  });
  const data = await api.settingInfo();
  assert.equal(data.available_points, 1200);
  assert.match(calls[0].url, /\/api\/web\/office\/v3\/setting_info$/);
  assert.equal(calls[0].options.headers.Authorization, "Bearer abc");
  assert.equal(calls[0].options.headers["X-Org-Code"], "org-1");
});

test("API 错误包含状态码与业务 code", async () => {
  const api = new RaccoonApi({
    token: "abc",
    fetchImpl: async () => ({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ code: 401, message: "token expired" }),
    }),
  });
  await assert.rejects(() => api.settingInfo(), (error) => {
    assert.equal(error.status, 401);
    assert.equal(error.code, 401);
    assert.match(error.message, /token expired/);
    return true;
  });
});
