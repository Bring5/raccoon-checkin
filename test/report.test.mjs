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

test("buildReport 支持多账号汇总与邮件主题", () => {
  const report = buildReport({
    ok: true,
    status: "claimed",
    date: "2026-12-17",
    totalAccounts: 2,
    successCount: 2,
    failedCount: 0,
    totalGrantedPoints: 600,
    durationMs: 42_000,
    accounts: [
      {
        account: "账号A",
        ok: true,
        status: "claimed",
        grantedPoints: 300,
        availablePoints: 1_500,
        deviceProfile: "android-webview",
        token: { daysLeft: 20, expiresAt: "2027-01-06T00:00:00.000Z" },
      },
      {
        account: "账号B",
        ok: true,
        status: "already_claimed",
        grantedPoints: null,
        availablePoints: 900,
        token: { daysLeft: 2, expiresAt: "2026-12-19T00:00:00.000Z" },
      },
    ],
  });
  assert.match(report.markdown, /账号A/);
  assert.match(report.markdown, /账号B/);
  assert.match(report.markdown, /今日合计：\+600/);
  assert.match(report.subject, /2\/2 成功/);
  assert.equal(report.payload.total_accounts, 2);
  assert.equal(report.payload.accounts.length, 2);
  assert.equal(report.payload.granted_points, 600);
  assert.equal(report.payload.summary, "✅ 2026-12-17 今日已领取 · 今日积分 600 · 可用 2400");
  assert.match(report.payload.report_text, /日期：2026-12-17/);
  assert.match(report.payload.report_text, /状态：今日已领取/);
  assert.match(report.payload.report_text, /今日积分：600/);
  assert.match(report.payload.report_text, /可用积分：2400/);
  assert.match(report.payload.report_text, /今日合计：\+600/);
  assert.match(report.payload.report_text, /账号A：✅ 领取成功（300） · 剩余 1500/);
  assert.match(report.payload.report_text, /账号B：☑️ 今日已领取（0） · 剩余 900/);
  assert.equal(report.payload.summary.split("\n").length, 1);
});

test("Hermes 模板把账号名里的星号换成全角，避免微信 Markdown 斜体", () => {
  const report = buildReport({
    ok: true,
    status: "already_claimed",
    date: "2026-12-26",
    totalAccounts: 1,
    totalGrantedPoints: 0,
    accounts: [{ account: "186****8269", ok: true, status: "already_claimed", availablePoints: 493 }],
  });
  assert.match(report.payload.report_text, /186＊＊＊＊8269：☑️ 今日已领取（0） · 剩余 493/);
  assert.ok(!report.payload.report_text.includes("****"));
});

test("buildReport 多账号有失败时整体标记失败", () => {
  const report = buildReport({
    ok: false,
    status: "failed",
    date: "2026-12-17",
    totalAccounts: 2,
    totalGrantedPoints: 300,
    error: "1 个账号失败：账号B（token 过期）",
    accounts: [
      {
        account: "账号A",
        ok: true,
        status: "claimed",
        grantedPoints: 300,
        token: { daysLeft: 20, expiresAt: "2027-01-06T00:00:00.000Z" },
      },
      {
        account: "账号B",
        ok: false,
        status: "failed",
        error: "token 过期",
      },
    ],
  });
  assert.match(report.markdown, /1\/2 个账号成功/);
  assert.match(report.markdown, /失败详情/);
  assert.match(report.subject, /1\/2 成功/);
  assert.equal(report.payload.ok, false);
  assert.equal(report.payload.failed_count, 1);
});

test("buildReport 空账号数组回退单账号失败日报", () => {
  const report = buildReport({
    ok: false,
    status: "failed",
    date: "2026-12-17",
    totalAccounts: 0,
    accounts: [],
    error: "XHX_ACCOUNTS 不是合法 JSON",
  });
  assert.match(report.markdown, /领取失败/);
  assert.match(report.markdown, /XHX_ACCOUNTS/);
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
