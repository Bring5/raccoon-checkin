#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { RaccoonApi, ApiError, dailyClaimState } from "./lib/api.mjs";
import { stripBearer, tokenInfo, refreshAccessToken } from "./lib/token.mjs";

let outputPath = "result.json";

const HELP = `小浣熊每日积分自动领取

用法:
  node checkin.mjs            查询并领取
  node checkin.mjs --status   只读巡检，不领取
  node checkin.mjs --debug    失败时保存截图/HTML
  node checkin.mjs --out result.json
                              指定结果文件（多账号脚本会为每个账号单独指定）
  node checkin.mjs --force-browser
                              即使今日已领取也走一次浏览器验证码（自检）

环境变量:
  XHX_TOKEN            必填，小浣熊登录 JWT（可带 Bearer 前缀）
  XHX_REFRESH_TOKEN    可选，刷新令牌；access token 过期时自动续期
  XHX_ORIGIN           可选，默认 https://xiaohuanxiong.com
  XHX_BROWSER_CHANNEL  可选，默认 chrome；可设为 msedge / chromium
  XHX_DEBUG_DIR        可选，失败时保存调试文件到该目录
  NOTIFY_WEBHOOK       可选，结果 POST 到该 webhook（由 report.mjs 发送）
`;

function parseArgs(argv) {
  const args = { status: false, debug: false, forceBrowser: false, help: false, out: "result.json" };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--status" || arg === "-s") args.status = true;
    else if (arg === "--debug") args.debug = true;
    else if (arg === "--force-browser") args.forceBrowser = true;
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

function availablePoints(settingInfo) {
  const value = Number(settingInfo?.available_points);
  return Number.isFinite(value) ? value : null;
}

function addTokenWarnings(warnings, info) {
  if (!info?.validJwt) {
    warnings.push("XHX_TOKEN 不是可解析的 JWT，无法判断到期时间。");
    return;
  }
  if (info.daysLeft !== null && info.daysLeft <= 7) {
    warnings.push(`XHX_TOKEN 将在 ${info.daysLeft} 天后过期，请及时更新 Secret。`);
  }
}

async function resolveToken(env) {
  let token = stripBearer(env.XHX_TOKEN);
  let refreshToken = stripBearer(env.XHX_REFRESH_TOKEN);
  if (!token) {
    throw new Error("缺少 XHX_TOKEN。请先运行 npm run login，或从浏览器导出登录 token。");
  }
  const origin = env.XHX_ORIGIN || "https://xiaohuanxiong.com";
  let info = tokenInfo(token);
  if (info.expired) {
    if (!refreshToken) {
      throw new Error("XHX_TOKEN 已过期，且没有配置 XHX_REFRESH_TOKEN。请重新获取 token。");
    }
    const refreshed = await refreshAccessToken({ refreshToken, origin });
    token = refreshed.accessToken;
    refreshToken = refreshed.refreshToken;
    info = tokenInfo(token);
  }
  return { token, refreshToken, origin, info };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(HELP);
    return 0;
  }
  outputPath = process.env.XHX_RESULT_PATH || args.out;

  const date = beijingDate();
  const started = Date.now();
  const warnings = [];
  const result = {
    ok: false,
    status: "failed",
    date,
    grantedPoints: null,
    availablePoints: null,
    claimStatus: null,
    browser: null,
    deviceProfile: null,
    durationMs: 0,
    token: null,
    forceBrowser: args.forceBrowser,
    captchaVerified: false,
    warnings,
    error: null,
  };

  try {
    const { token, refreshToken, origin, info } = await resolveToken(process.env);
    result.token = {
      validJwt: info.validJwt,
      expiresAt: info.expiresAt,
      daysLeft: info.daysLeft,
      expired: info.expired,
    };
    addTokenWarnings(warnings, info);
    if (refreshToken && info.daysLeft !== null && info.daysLeft <= 1) {
      warnings.push("XHX_REFRESH_TOKEN 已用于续期；如收到新的 refresh token，请同步更新 Secret。");
    }

    const api = new RaccoonApi({ token, origin });
    let settingInfo = await api.settingInfo();
    let state = dailyClaimState(settingInfo);
    result.claimStatus = state.status;
    result.availablePoints = availablePoints(settingInfo);

    if (args.status) {
      result.ok = true;
      result.status = state.status === "claimed" ? "already_claimed" : "skipped";
      if (state.status !== "claimed") {
        warnings.push(
          state.status === "claimable"
            ? "只读巡检：今日积分尚未领取。"
            : `只读巡检：daily_point_claim.status=${state.status}。`,
        );
      }
      return finish(result, started, 0);
    }

    if (state.status === "claimed" && !args.forceBrowser) {
      result.ok = true;
      result.status = "already_claimed";
      return finish(result, started, 0);
    }

    if (state.status !== "claimable" && !args.forceBrowser) {
      result.ok = true;
      result.status = "not_claimable";
      warnings.push(
        state.enabled
          ? `当前状态为 ${state.status}，未触发领取。`
          : "账号未开启每日积分领取。",
      );
      return finish(result, started, 0);
    }

    if (state.status === "claimed" && args.forceBrowser) {
      warnings.push("已领取状态下强制执行浏览器验证码自检；不会重复加分。");
    }

    const { claimInBrowser } = await import("./lib/browser-claim.mjs");
    const claimOptions = {
      token,
      origin,
      headless: process.env.XHX_HEADLESS !== "0",
      debugDir: args.debug ? process.env.XHX_DEBUG_DIR || "debug" : "",
    };
    // 验证码初始化在托管 runner 上偶尔会因网络/风控时序失败，整轮浏览器流程最多重跑一次。
    const maxPasses = 2;
    let browserResult = null;
    let lastBrowserError = null;
    for (let pass = 1; pass <= maxPasses; pass += 1) {
      try {
        browserResult = await claimInBrowser(claimOptions);
        lastBrowserError = null;
        break;
      } catch (error) {
        lastBrowserError = error;
        const brief = String(error?.message || error).slice(0, 300);
        if (pass < maxPasses) {
          const pauseSec = 15;
          warnings.push(`第 ${pass} 轮浏览器领取失败，${pauseSec} 秒后重试：${brief}`);
          console.error(`[retry] pass ${pass} failed: ${brief}; retrying in ${pauseSec}s`);
          await new Promise((resolve) => setTimeout(resolve, pauseSec * 1_000));
        }
      }
    }
    if (lastBrowserError) throw lastBrowserError;
    result.browser = browserResult.browser;
    result.deviceProfile = browserResult.deviceProfile || null;
    result.grantedPoints = browserResult.grantedPoints ?? null;
    result.availablePoints = browserResult.availablePoints ?? result.availablePoints;
    result.captchaVerified = Boolean(
      browserResult.outcome === "claimed" || browserResult.outcome === "already_claimed",
    );

    settingInfo = await api.settingInfo();
    state = dailyClaimState(settingInfo);
    result.claimStatus = state.status;
    result.availablePoints = availablePoints(settingInfo) ?? result.availablePoints;

    if (browserResult.outcome === "claimed") {
      result.ok = true;
      result.status = "claimed";
      result.grantedPoints = browserResult.grantedPoints ?? state.points ?? 300;
    } else if (browserResult.outcome === "already_claimed") {
      result.ok = true;
      result.status = "already_claimed";
      if (args.forceBrowser) {
        result.captchaVerified = true;
      }
    } else {
      throw new Error(`浏览器领取返回未知结果：${browserResult.outcome}`);
    }

    return finish(result, started, result.ok ? 0 : 1);
  } catch (error) {
    result.ok = false;
    result.status = "failed";
    result.error =
      error instanceof ApiError
        ? `${error.message}（HTTP ${error.status}, code=${error.code ?? "-"}）`
        : String(error?.message || error).slice(0, 1_000);
    return finish(result, started, 1);
  }
}

function finish(result, started, exitCode) {
  result.durationMs = Date.now() - started;
  writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return exitCode;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
