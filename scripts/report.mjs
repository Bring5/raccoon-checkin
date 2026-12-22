#!/usr/bin/env node
import { appendFileSync, writeFileSync } from "node:fs";
import { buildReport, readResult, sendWebhook } from "../lib/report.mjs";

const result = readResult(process.argv[2] || "result.json");
const report = buildReport(result);
const markdown = `${report.markdown.trimEnd()}\n`;

writeFileSync("email.md", markdown, "utf8");
writeFileSync("email-subject.txt", `${report.subject}\n`, "utf8");
process.stdout.write(markdown);

if (process.env.GITHUB_STEP_SUMMARY) {
  try {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown, "utf8");
  } catch (error) {
    console.error(`无法写入 GITHUB_STEP_SUMMARY：${error.message}`);
  }
}

if (process.env.GITHUB_OUTPUT) {
  try {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `mail_subject=${report.subject.replace(/\r?\n/g, " ")}\nresult_status=${String(result.status || "").replace(/\r?\n/g, " ")}\n`,
      "utf8",
    );
  } catch (error) {
    console.error(`无法写入 GITHUB_OUTPUT：${error.message}`);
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
