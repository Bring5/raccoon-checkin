import test from "node:test";
import assert from "node:assert/strict";
import { buildReport, readResult, sendWebhook } from "../lib/report.mjs";

test("buildReport 生成中文日报与 webhook payload", () => {
  const report = buildReport({
    ok: true,
    status: "claimed",
    date: "2026-12-17",
    grantedPoints: 300,
    availablePoints: 1500,
    browser: "chrome",
    durationMs: 12_345,
    token: { daysLeft: 20, expiresAt: "2027-01-06T00:00:00.000Z" },
    warnings: ["测试提醒"],
  });
  assert.match(report.markdown, /领取成功/);
  assert.match(report.markdown, /300/);
  assert.match(report.markdown, /测试提醒/);
  assert.equal(report.payload.granted_points, 300);
  assert.equal(report.payload.ok, true);
});

test("buildReport 失败时展示错误", () => {
  const report = buildReport({
    ok: false,
    status: "failed",
    date: "2026-12-17",
    error: "boom",
    durationMs: 1,
  });
  assert.match(report.markdown, /领取失败/);
  assert.match(report.markdown, /boom/);
  assert.equal(report.payload.ok, false);
});

test("readResult 对缺失文件返回失败结果", () => {
  const result = readResult("/definitely/not/here/result.json");
  assert.equal(result.ok, false);
  assert.equal(result.status, "failed");
  assert.match(result.error, /result\.json/);
});

test("sendWebhook 正常与失败路径", async () => {
  let received = null;
  const ok = await sendWebhook("https://example.test/hook", { a: 1 }, async (url, options) => {
    received = { url, body: options.body };
    return { ok: true, status: 200 };
  });
  assert.equal(ok.sent, true);
  assert.equal(received.url, "https://example.test/hook");
  assert.equal(JSON.parse(received.body).a, 1);

  const failed = await sendWebhook("https://example.test/hook", {}, async () => ({
    ok: false,
    status: 500,
  }));
  assert.deepEqual(failed, { sent: false, reason: "HTTP 500" });

  assert.deepEqual(await sendWebhook("", {}), { sent: false, reason: "not-configured" });
});
