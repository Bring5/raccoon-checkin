#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseAccounts } from "./lib/accounts.mjs";

const HELP = `小浣熊多账号每日积分自动领取

用法:
  node multi-checkin.mjs              依次为每个账号查询并领取
  node multi-checkin.mjs --status     只读巡检，不领取
  node multi-checkin.mjs --debug      失败时保存每个账号的截图/HTML
  node multi-checkin.mjs --force-browser
                                      已领取时也走一次验证码自检

账号配置（环境变量，推荐放在仓库 Secret）:
  XHX_ACCOUNTS   JSON 数组，例如：
                 [{"name":"账号A","token":"eyJ..."},{"name":"账号B","token":"eyJ..."}]
                 也支持 ["tokenA","tokenB"]；对象可选 refreshToken。
  XHX_TOKEN      未配置 XHX_ACCOUNTS 时作为单账号回退。
  XHX_REFRESH_TOKEN  单账号回退时可选的刷新令牌。
`;

let outputPath = "result.json";

function parseArgs(argv) {
  const args = {
    status: false,
    debug: false,
    forceBrowser: false,
    help: false,
    keep: false,
    out: "result.json",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--status" || arg === "-s") args.status = true;
    else if (arg === "--debug") args.debug = true;
    else if (arg === "--force-browser") args.forceBrowser = true;
    else if (arg === "--keep") args.keep = true;
    else if (arg === "--out") {
      const value = argv[++i];
      if (!value) throw new Error("--out 需要一个文件路径");
      args.out = value;
    } else if (arg === "--help" || arg === "-h") args.help = true;
    else throw new Error(`未知参数：${arg}`);
  }
  return args;
}

function beijingDate(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function readAccountResult(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function placeholderResult(account, error) {
  return {
    ok: false,
    status: "failed",
    account: account.name,
    date: beijingDate(),
    grantedPoints: null,
    availablePoints: null,
    browser: null,
    deviceProfile: null,
    durationMs: 0,
    token: null,
    warnings: [],
    error,
  };
}

function runAccount(account, index, args, workDir) {
  const outPath = join(workDir, `account-${index + 1}.json`);
  const env = {
    ...process.env,
    XHX_TOKEN: account.token,
    XHX_REFRESH_TOKEN: account.refreshToken || "",
    XHX_ACCOUNT_NAME: account.name,
  };
  delete env.XHX_ACCOUNTS;
  delete env.XHX_RESULT_PATH;
  // 子进程只需要签到凭据，不要把 SMTP / webhook 密钥带进浏览器环境。
  delete env.SMTP_USERNAME;
  delete env.SMTP_PASSWORD;
  delete env.MAIL_TO;
  delete env.NOTIFY_WEBHOOK;
  delete env.NOTIFY_EMAIL;
  delete env.SMTP_SERVER;
  delete env.SMTP_PORT;
  delete env.SMTP_SECURE;

  if (args.debug) {
    env.XHX_DEBUG_DIR = join("debug", `account-${index + 1}`);
  }

  const childArgs = ["checkin.mjs", "--out", outPath];
  if (args.status) childArgs.push("--status");
  if (args.debug) childArgs.push("--debug");
  if (args.forceBrowser) childArgs.push("--force-browser");

  console.log(`\n===== [${index + 1}/${args.total}] ${account.name} =====`);
  const child = spawnSync(process.execPath, childArgs, {
    cwd: process.cwd(),
    env,
    encoding: "utf8",
    timeout: 5 * 60 * 1_000,
    maxBuffer: 16 * 1024 * 1024,
  });

  if (child.stdout) process.stdout.write(child.stdout);
  if (child.stderr) process.stderr.write(child.stderr);

  const result = readAccountResult(outPath);
  if (result && typeof result === "object") {
    result.account = account.name;
    result.accountIndex = index + 1;
    return result;
  }

  const reason = child.error
    ? String(child.error.message || child.error)
    : `子进程退出码 ${child.status ?? "未知"}，未生成结果文件`;
  return placeholderResult(account, reason);
}

function writeAggregate(result) {
  writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");
  process.stdout.write(`\n${JSON.stringify(result, null, 2)}\n`);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(HELP);
    return 0;
  }
  outputPath = process.env.XHX_RESULT_PATH || args.out;

  const started = Date.now();
  const date = beijingDate();
  let accounts;
  try {
    accounts = parseAccounts(process.env);
  } catch (error) {
    const result = {
      ok: false,
      status: "failed",
      date,
      totalAccounts: 0,
      successCount: 0,
      failedCount: 0,
      totalGrantedPoints: 0,
      durationMs: Date.now() - started,
      accounts: [],
      warnings: [],
      error: String(error?.message || error).slice(0, 2_000),
    };
    writeAggregate(result);
    return 1;
  }

  args.total = accounts.length;
  const workDir = resolve(".multi-checkin");
  mkdirSync(workDir, { recursive: true });

  const results = [];
  try {
    for (let index = 0; index < accounts.length; index += 1) {
      try {
        results.push(runAccount(accounts[index], index, args, workDir));
      } catch (error) {
        results.push(
          placeholderResult(accounts[index], `启动签到子进程失败：${String(error?.message || error)}`),
        );
      }
    }
  } finally {
    if (!args.keep) rmSync(workDir, { recursive: true, force: true });
  }

  // 单账号保持旧版 result.json / 日报格式，避免已有用户的输出突然变化。
  if (results.length === 1) {
    const only = results[0];
    writeAggregate(only);
    console.log(
      `\n汇总：1 个账号，${only.ok ? "成功" : "失败"}，今日共 +${Number(only.grantedPoints) || 0} 积分`,
    );
    return only.ok ? 0 : 1;
  }

  const failed = results.filter((item) => item.ok !== true);
  const claimed = results.filter((item) => item.status === "claimed");
  const alreadyClaimed = results.filter((item) => item.status === "already_claimed");
  const skipped = results.filter(
    (item) => item.ok === true && item.status !== "claimed" && item.status !== "already_claimed",
  );
  const totalGrantedPoints = results.reduce((total, item) => {
    const points = Number(item.grantedPoints);
    return total + (Number.isFinite(points) ? points : 0);
  }, 0);

  const warnings = [
    ...new Set(
      results.flatMap((item) =>
        (Array.isArray(item.warnings) ? item.warnings : []).map(
          (warning) => `${item.account}：${warning}`,
        ),
      ),
    ),
  ];

  const error =
    failed.length > 0
      ? `${failed.length} 个账号失败：${failed
          .map((item) => `${item.account}（${item.error || item.status}）`)
          .join("；")}`
      : null;

  const result = {
    ok: failed.length === 0,
    status:
      failed.length > 0
        ? "failed"
        : claimed.length > 0
          ? "claimed"
          : alreadyClaimed.length > 0
            ? "already_claimed"
            : skipped.length > 0
              ? "skipped"
              : "failed",
    date,
    totalAccounts: results.length,
    successCount: results.length - failed.length,
    failedCount: failed.length,
    claimedCount: claimed.length,
    alreadyClaimedCount: alreadyClaimed.length,
    skippedCount: skipped.length,
    totalGrantedPoints,
    durationMs: Date.now() - started,
    accounts: results,
    warnings,
    error,
  };

  writeAggregate(result);
  console.log(
    `\n汇总：${result.totalAccounts} 个账号，成功 ${result.successCount}，失败 ${result.failedCount}，` +
      `今日共 +${result.totalGrantedPoints} 积分`,
  );
  return result.ok ? 0 : 1;
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
