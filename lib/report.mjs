import { readFileSync } from "node:fs";

const STATUS_META = {
  claimed: { emoji: "✅", label: "领取成功" },
  already_claimed: { emoji: "☑️", label: "今日已领取" },
  not_claimable: { emoji: "⏸️", label: "当前不可领取" },
  skipped: { emoji: "⏸️", label: "已跳过" },
  failed: { emoji: "❌", label: "领取失败" },
};

function formatDuration(milliseconds) {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return "-";
  if (milliseconds < 1_000) return `${milliseconds} ms`;
  return `${(milliseconds / 1_000).toFixed(1)} s`;
}

function tokenLine(token) {
  if (!token) return "-";
  if (token.daysLeft === null || token.daysLeft === undefined) return "无法解析到期时间";
  const suffix = token.daysLeft <= 3 ? " ⚠️ 即将过期" : "";
  return `${token.expiresAt?.slice(0, 10) || "未知"}（剩余 ${token.daysLeft} 天）${suffix}`;
}

function plainAccountName(value) {
  return String(value || "未命名").replace(/\*/g, "＊").replace(/_/g, "＿").replace(/`/g, "＇");
}

function cell(value, maxLength = 80) {
  const text = String(value ?? "-").replace(/\r?\n/g, " ").replace(/\|/g, "\\|");
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

function buildMultiReport(result) {
  const accounts = Array.isArray(result.accounts) ? result.accounts : [];
  const failed = accounts.filter((account) => account.ok !== true);
  const success = accounts.length - failed.length;
  const totalPoints =
    result.totalGrantedPoints ??
    accounts.reduce((total, account) => {
      const points = Number(account.grantedPoints);
      return total + (Number.isFinite(points) ? points : 0);
    }, 0);
  const availableTotal = accounts.reduce((total, account) => total + (Number(account.availablePoints) || 0), 0);
  const emoji = failed.length > 0 ? "⚠️" : "✅";
  const label =
    failed.length > 0
      ? `${success}/${accounts.length} 个账号成功`
      : `${accounts.length} 个账号全部成功`;
  const lines = [
    `## ${emoji} 小浣熊每日积分 · ${result.date || "未知日期"}`,
    "",
    `**${label}**`,
    "",
    "| 账号 | 结果 | 今日积分 | 可用积分 | Token 到期 | 备注 |",
    "| --- | --- | ---: | ---: | --- | --- |",
  ];

  for (const account of accounts) {
    const meta = STATUS_META[account.status] || STATUS_META.failed;
    const note =
      account.error
        ? cell(account.error, 60)
        : account.deviceProfile
          ? `画像：${cell(account.deviceProfile, 30)}`
          : account.forceBrowser && account.captchaVerified
            ? "验证码自检通过"
            : "-";
    lines.push(
      `| ${cell(account.account || "未命名")} | ${meta.emoji} ${meta.label} | ` +
        `${account.grantedPoints ?? "-"} | ${account.availablePoints ?? "-"} | ` +
        `${tokenLine(account.token)} | ${note} |`,
    );
  }

  lines.push("", `**今日合计：+${totalPoints} 积分**`);
  if (result.error) {
    lines.push("", "### 失败详情", "", "```text", String(result.error).slice(0, 2_000), "```");
  }
  const warnings = Array.isArray(result.warnings) ? result.warnings : [];
  if (warnings.length) {
    lines.push("", "### 提醒", "");
    for (const warning of warnings) lines.push(`- ${warning}`);
  }
  lines.push(
    "",
    "<sub>非官方接口，仅供个人学习；如遇接口变更请更新项目。</sub>",
    "",
  );

  const text = [
    `${emoji} 小浣熊每日积分 ${label}`,
    `日期：${result.date || "未知"}`,
    `今日合计：+${totalPoints}`,
    ...accounts.map((account) => {
      const meta = STATUS_META[account.status] || STATUS_META.failed;
      const points = account.grantedPoints ? `+${account.grantedPoints}` : "0";
      return `${account.account || "未命名"}：${meta.emoji} ${meta.label}（${points}）`;
    }),
    result.error ? `错误：${result.error}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const reportDate = result.date || "未知日期";
  const overallStatus = failed.length === 0 ? "今日已领取" : success > 0 ? "部分成功" : "领取失败";
  const briefSummary = `${emoji} ${reportDate} ${overallStatus} · 今日积分 ${totalPoints} · 可用 ${availableTotal}`;
  const briefReport = [
    `日期：${reportDate}`,
    `状态：${overallStatus}`,
    `今日积分：${totalPoints}`,
    `可用积分：${availableTotal}`,
    "",
    `${emoji} 小浣熊每日积分 ${label}`,
    `日期：${reportDate}`,
    `今日合计：+${totalPoints}`,
    ...accounts.map((account) => {
      const meta = STATUS_META[account.status] || STATUS_META.failed;
      if (account.ok !== true) {
        const detail = account.error ? `（${String(account.error).replace(/\r?\n/g, " ").slice(0, 100)}）` : "";
        return `${plainAccountName(account.account)}：${meta.emoji} ${meta.label}${detail}`;
      }
      const points = Number(account.grantedPoints) || 0;
      const remaining = Number.isFinite(Number(account.availablePoints)) ? ` · 剩余 ${account.availablePoints}` : "";
      return `${plainAccountName(account.account)}：${meta.emoji} ${meta.label}（${points}）${remaining}`;
    }),
    ...(result.error ? [`错误：${String(result.error).replace(/\r?\n/g, " ").slice(0, 200)}`] : []),
  ].join("\n");

  return {
    markdown: lines.join("\n"),
    text,
    subject: `${emoji} 小浣熊每日积分 · ${success}/${accounts.length} 成功 · ${result.date || ""}`.trim(),
    payload: {
      title: "小浣熊每日积分",
      status: result.status,
      ok: result.ok === true,
      date: result.date || null,
      total_accounts: accounts.length,
      success_count: success,
      failed_count: failed.length,
      granted_points: totalPoints,
      available_points: availableTotal,
      summary: briefSummary,
      report_text: briefReport,
      error: result.error || null,
      accounts: accounts.map((account) => ({
        name: account.account || null,
        status: account.status,
        ok: account.ok === true,
        granted_points: account.grantedPoints ?? null,
        available_points: account.availablePoints ?? null,
        device_profile: account.deviceProfile || null,
        error: account.error || null,
      })),
      text,
    },
  };
}

export function buildReport(result) {
  if (Array.isArray(result.accounts) && result.accounts.length > 0) {
    return buildMultiReport(result);
  }
  const meta = STATUS_META[result.status] || STATUS_META.failed;
  const lines = [
    `## ${meta.emoji} 小浣熊每日积分 · ${result.date || "未知日期"}`,
    "",
    `**结果：${meta.label}**`,
    "",
    "| 项目 | 内容 |",
    "| --- | --- |",
    `| 今日积分 | ${result.grantedPoints ?? "-"} |`,
    `| 可用积分 | ${result.availablePoints ?? "-"} |`,
    `| 执行方式 | ${result.browser ? "真实浏览器 + 阿里云验证码" : "仅 API 查询"} |`,
    `| 浏览器 | ${result.browser || "-"} |`,
    `| 耗时 | ${formatDuration(result.durationMs)} |`,
    `| Token 到期 | ${tokenLine(result.token)} |`,
  ];
  if (result.error) {
    lines.push("", "### 错误", "", "```text", String(result.error).slice(0, 2_000), "```");
  }
  if (Array.isArray(result.warnings) && result.warnings.length) {
    lines.push("", "### 提醒", "");
    for (const warning of result.warnings) lines.push(`- ${warning}`);
  }
  if (result.forceBrowser && result.captchaVerified) {
    lines.push("", "> 本次为验证码链路自检：领取接口返回“已领取”，说明滑块验证已通过。");
  }
  lines.push(
    "",
    "<sub>非官方接口，仅供个人学习；如遇接口变更请更新项目。</sub>",
    "",
  );
  const markdown = lines.join("\n");
  const text = [
    `${meta.emoji} 小浣熊每日积分 ${meta.label}`,
    `日期：${result.date || "未知"}`,
    `今日积分：${result.grantedPoints ?? "-"}`,
    `可用积分：${result.availablePoints ?? "-"}`,
    result.error ? `错误：${result.error}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return {
    markdown,
    text,
    subject: `${meta.emoji} 小浣熊每日积分 ${meta.label} ${result.date || ""}`.trim(),
    payload: {
      title: "小浣熊每日积分",
      status: result.status,
      ok: result.ok === true,
      date: result.date || null,
      granted_points: result.grantedPoints ?? null,
      available_points: result.availablePoints ?? null,
      error: result.error || null,
      text,
    },
  };
}

export function readResult(path = "result.json") {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return {
      ok: false,
      status: "failed",
      date: new Date().toISOString().slice(0, 10),
      error: `未找到或无法解析 ${path}，签到脚本可能提前崩溃`,
      durationMs: 0,
      warnings: [],
    };
  }
}

export async function sendWebhook(url, payload, fetchImpl = fetch) {
  if (!url) return { sent: false, reason: "not-configured" };
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) return { sent: false, reason: `HTTP ${response.status}` };
    return { sent: true };
  } catch (error) {
    return { sent: false, reason: String(error?.message || error).slice(0, 200) };
  }
}
