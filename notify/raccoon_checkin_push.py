#!/usr/bin/env python3
"""Hermes webhook 路由脚本：小浣熊签到 payload → 投递文本。

约定（见 gateway/platforms/webhook_filters.py::run_route_script）：
  - stdin：JSON payload
  - stdout：JSON 对象（会覆盖/合并 payload，用于后续 prompt 模板渲染）
  - 空输出 / [SILENT] / 非零退出码 → 忽略该事件

它只做「把签到日报变成投递文本」，不做任何 AI 推理、不联网、不改任何外部状态。
payload 兼容两种来源：
  1) scripts/report.mjs 的 report.payload：
     {title, status, ok, date, granted_points, available_points, error, text}
  2) 手工/测试 payload：{event_type: "raccoon_checkin", summary: "...", report_text: "..."} 等
"""
from __future__ import annotations

import json
import sys


def _num(value):
    if value is None or value == "":
        return "-"
    return value


def main() -> int:
    raw = sys.stdin.read()
    try:
        payload = json.loads(raw) if raw.strip() else {}
    except json.JSONDecodeError:
        return 1  # 非法 payload：忽略事件

    if not isinstance(payload, dict):
        return 1

    # 已带 summary / report_text 的测试或上游格式：原样透传，保证 prompt 模板能取到
    if payload.get("summary") or payload.get("report_text"):
        out = dict(payload)
        out.setdefault("summary", payload.get("summary") or "")
        out.setdefault("report_text", payload.get("report_text") or "")
        print(json.dumps(out, ensure_ascii=False))
        return 0

    date = str(payload.get("date") or "未知日期")
    status = str(payload.get("status") or "unknown")
    ok = payload.get("ok") is True
    granted = _num(payload.get("granted_points", payload.get("grantedPoints")))
    available = _num(payload.get("available_points", payload.get("availablePoints")))
    error = str(payload.get("error") or "").strip()

    label = {
        "claimed": "领取成功",
        "already_claimed": "今日已领取",
        "failed": "领取失败",
        "script_error": "脚本异常",
    }.get(status, status)

    summary = f"{'✅' if ok else '⚠️'} {date} {label} · 今日积分 {granted} · 可用 {available}".strip()

    lines = [
        f"日期：{date}",
        f"状态：{label}",
        f"今日积分：{granted}",
        f"可用积分：{available}",
    ]
    if error:
        lines.append(f"错误：{error}")
    if payload.get("text"):
        lines.append("")
        lines.append(str(payload["text"]))
    report_text = "\n".join(lines)

    out = dict(payload)
    out["summary"] = summary
    out["report_text"] = report_text
    print(json.dumps(out, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
