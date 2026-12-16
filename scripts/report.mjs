#!/usr/bin/env node
import { appendFileSync } from "node:fs";
import { buildReport, readResult, sendWebhook } from "../lib/report.mjs";

const result = readResult(process.argv[2] || "result.json");
const report = buildReport(result);

process.stdout.write(`${report.markdown}\n`);

if (process.env.GITHUB_STEP_SUMMARY) {
  try {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report.markdown}\n`, "utf8");
  } catch (error) {
    console.error(`无法写入 GITHUB_STEP_SUMMARY：${error.message}`);
  }
}

const webhookUrl = String(process.env.NOTIFY_WEBHOOK || "").trim();
if (webhookUrl) {
  const sent = await sendWebhook(webhookUrl, report.payload);
  if (sent.sent) {
    console.log("✅ webhook 已发送");
  } else {
    console.log(`::warning::webhook 未发送：${sent.reason}`);
  }
} else {
  console.log("ℹ️ 未配置 NOTIFY_WEBHOOK，跳过 webhook 通知");
}

if (result.ok !== true) {
  console.error(`::error::今日签到未确认成功：${result.error || result.status}`);
  process.exitCode = 1;
}
