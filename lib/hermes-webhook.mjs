import { createHmac, randomBytes } from "node:crypto";

export const HERMES_EVENT = "raccoon_checkin";

/** Hermes generic V2 signature: hex(HMAC_SHA256(secret, "<unix-seconds>." + rawBody)). */
export function signHermesV2(secret, timestamp, rawBody) {
  return createHmac("sha256", secret).update(`${timestamp}.`).update(rawBody).digest("hex");
}

function isLoopbackOrPrivate(hostname) {
  if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]") return true;
  if (/^127\./.test(hostname) || /^10\./.test(hostname) || /^192\.168\./.test(hostname)) return true;
  const m = /^172\.(\d+)\./.exec(hostname);
  return Boolean(m && Number(m[1]) >= 16 && Number(m[1]) <= 31);
}

/** Native Hermes direct-delivery route (generic V2 signature; no AI reply). */
export async function sendHermesWebhook(url, payload, { secret, fetchImpl = fetch, now = Date.now, timeoutMs = 15000 } = {}) {
  const target = String(url || "").trim();
  if (!target) return { sent: false, reason: "未配置 HERMES_WEBHOOK_URL" };
  if (typeof secret !== "string" || secret.length < 32) return { sent: false, reason: "需要至少 32 个字符的 HERMES_WEBHOOK_SECRET" };
  let parsed;
  try { parsed = new URL(target); } catch { return { sent: false, reason: "HERMES_WEBHOOK_URL 不是合法 URL" }; }
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopbackOrPrivate(parsed.hostname))) {
    return { sent: false, reason: "HERMES_WEBHOOK_URL 必须使用 HTTPS 或内网/回环 HTTP" };
  }
  const rawBody = JSON.stringify({ ...payload, event_type: HERMES_EVENT });
  const timestamp = String(Math.floor(now() / 1000));
  const signature = signHermesV2(secret, timestamp, rawBody);
  const deliveryId = randomBytes(16).toString("hex");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(parsed, {
      method: "POST",
      redirect: "error",
      signal: controller.signal,
      body: rawBody,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "x-github-event": HERMES_EVENT,
        "x-github-delivery": deliveryId,
        "x-webhook-timestamp": timestamp,
        "x-webhook-signature-v2": signature,
      },
    });
    if (!response.ok) return { sent: false, reason: "HTTP " + response.status };
    let ack = null;
    try { ack = await response.json(); } catch { /* require a definitive direct-delivery acknowledgement */ }
    if (!ack || ack.status !== "delivered") return { sent: false, reason: ack?.error || "Hermes 未确认送达" };
    return { sent: true, status: response.status, deliveryId: ack.delivery_id || deliveryId };
  } catch (error) {
    return { sent: false, reason: error.name === "AbortError" ? "请求超时" : String(error.message || error) };
  } finally { clearTimeout(timer); }
}
