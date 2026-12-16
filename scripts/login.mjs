#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { tokenInfo } from "../lib/token.mjs";

const args = new Set(process.argv.slice(2));
const outputIndex = process.argv.indexOf("--out");
const outputPath = outputIndex >= 0 ? process.argv[outputIndex + 1] : "";
const origin = process.env.XHX_ORIGIN || "https://xiaohuanxiong.com";
const timeoutMinutes = Number(process.env.XHX_LOGIN_TIMEOUT_MINUTES || 10);

if (args.has("--help") || args.has("-h")) {
  console.log(`用法: npm run login [-- --out token.txt]

会打开一个真实 Chrome 窗口：
1. 用手机号/验证码或扫码登录小浣熊；
2. 登录成功后脚本自动读取 xhx_token；
3. 把输出的 XHX_TOKEN 填到 GitHub 仓库 Secrets。

默认最多等待 ${timeoutMinutes} 分钟。`);
  process.exit(0);
}

const browser = await chromium.launch({
  channel: process.env.XHX_BROWSER_CHANNEL || "chrome",
  headless: false,
  args: ["--disable-blink-features=AutomationControlled", "--no-sandbox"],
});
const context = await browser.newContext({
  locale: "zh-CN",
  timezoneId: "Asia/Shanghai",
  viewport: { width: 1280, height: 860 },
});
const page = await context.newPage();
await page.goto(`${origin}/login?product_code=work&lang=zh`, {
  waitUntil: "domcontentloaded",
  timeout: 60_000,
});

console.log("请在弹出的 Chrome 窗口里完成登录……");
const deadline = Date.now() + timeoutMinutes * 60_000;
let token = "";
while (Date.now() < deadline) {
  const cookies = await context.cookies(origin);
  const found = cookies.find((cookie) => cookie.name === "xhx_token" && cookie.value);
  if (found) {
    token = found.value;
    break;
  }
  await page.waitForTimeout(1_000);
}

await browser.close().catch(() => {});
if (!token) {
  console.error(`等待登录超时（${timeoutMinutes} 分钟），未找到 xhx_token。`);
  process.exit(1);
}

const info = tokenInfo(token);
console.log("");
console.log("登录成功。把下面这一行保存到 GitHub 仓库 Secret：XHX_TOKEN");
console.log("");
console.log(`XHX_TOKEN=${token}`);
console.log("");
if (info.expiresAt) {
  console.log(`到期时间：${info.expiresAt}（约 ${info.daysLeft} 天）`);
}
if (outputPath) {
  writeFileSync(outputPath, `XHX_TOKEN=${token}\n`, { encoding: "utf8", mode: 0o600 });
  console.log(`已写入 ${outputPath}（已加入 .gitignore，不要提交）。`);
}
