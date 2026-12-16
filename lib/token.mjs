const DEFAULT_ORIGIN = "https://xiaohuanxiong.com";

export function stripBearer(value) {
  return String(value || "")
    .trim()
    .replace(/^Bearer\s+/i, "")
    .trim();
}

export function decodeJwt(token) {
  const parts = stripBearer(token).split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return payload && typeof payload === "object" ? payload : null;
  } catch {
    return null;
  }
}

export function tokenInfo(token, now = Date.now()) {
  const payload = decodeJwt(token);
  const exp = Number(payload?.exp);
  if (!Number.isFinite(exp) || exp <= 0) {
    return { validJwt: false, expiresAt: null, daysLeft: null, expired: false };
  }
  const expiresAt = new Date(exp * 1000);
  const daysLeft = Math.max(0, Math.round(((exp * 1000 - now) / 86_400_000) * 10) / 10);
  return {
    validJwt: true,
    expiresAt: expiresAt.toISOString(),
    daysLeft,
    expired: exp * 1000 <= now,
    subject: payload.sub || null,
  };
}

export async function refreshAccessToken({
  refreshToken,
  origin = DEFAULT_ORIGIN,
  fetchImpl = fetch,
} = {}) {
  const token = stripBearer(refreshToken);
  if (!token) throw new Error("缺少 refresh token");
  const response = await fetchImpl(`${origin.replace(/\/+$/, "")}/api/web/auth/v1/refresh`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-Raccoon-Language": "zh",
    },
    body: JSON.stringify({ refresh_token: token }),
  });
  const text = await response.text();
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    payload = { message: text.slice(0, 300) };
  }
  if (!response.ok || Number(payload?.code) !== 0) {
    const message = payload?.message || payload?.details || `HTTP ${response.status}`;
    throw new Error(`刷新登录态失败：${message}`);
  }
  const data = payload?.data && typeof payload.data === "object" ? payload.data : {};
  const accessToken = stripBearer(
    data.access_token || data.accessToken || data.token || "",
  );
  if (!accessToken) throw new Error("刷新登录态响应缺少 access_token");
  return {
    accessToken,
    refreshToken: stripBearer(
      data.refresh_token || data.refreshToken || token,
    ),
    expiresIn: data.expires_in || data.expiresIn || null,
  };
}
