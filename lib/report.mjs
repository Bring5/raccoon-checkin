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

export function buildReport(result) {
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
