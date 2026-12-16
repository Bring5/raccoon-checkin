import { stripBearer } from "./token.mjs";

const DEFAULT_ORIGIN = "https://xiaohuanxiong.com";

export class ApiError extends Error {
  constructor(message, { status = 0, code = null, bizCode = null, payload = null } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.bizCode = bizCode;
    this.payload = payload;
  }
}

export function classifyClaimCode(payload) {
  const code = Number(payload?.code);
  switch (code) {
    case 0:
      return { kind: "claimed", retry: false };
    case 1000201:
      return { kind: "captcha_invalid", retry: true };
    case 1000202:
      return { kind: "captcha_unavailable", retry: false };
    case 1000203:
      return { kind: "claim_expired", retry: false };
    case 1000204:
      return { kind: "already_claimed", retry: false };
    case 1000205:
      return { kind: "processing", retry: true };
    case 1000206:
      return { kind: "claim_failed", retry: true };
    case 1000207:
      return { kind: "claim_expired", retry: false };
    default:
      return { kind: "unknown", retry: false };
  }
}

export class RaccoonApi {
  constructor({ token, origin = DEFAULT_ORIGIN, orgCode = "", fetchImpl = fetch } = {}) {
    this.token = stripBearer(token);
    this.origin = origin.replace(/\/+$/, "");
    this.orgCode = String(orgCode || "").trim();
    this.fetchImpl = fetchImpl;
  }

  async request(path, { method = "GET", body = null, headers = {} } = {}) {
    const response = await this.fetchImpl(`${this.origin}${path}`, {
      method,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${this.token}`,
        "X-Raccoon-Language": "zh",
        ...(this.orgCode ? { "X-Org-Code": this.orgCode } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await response.text();
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { message: text.replace(/\s+/g, " ").slice(0, 300) };
    }
    if (!response.ok || Number(payload?.code) !== 0) {
      const message = payload?.message || payload?.details || `HTTP ${response.status}`;
      throw new ApiError(`小浣熊接口返回错误：${message}`, {
        status: response.status,
        code: Number.isFinite(Number(payload?.code)) ? Number(payload.code) : null,
        bizCode: payload?.biz_code || null,
        payload,
      });
    }
    return payload;
  }

  async settingInfo() {
    const payload = await this.request("/api/web/office/v3/setting_info");
    return payload.data || {};
  }

  async prepareDailyClaim() {
    return this.request("/api/web/points/v2/daily-claim/prepare", {
      method: "POST",
      body: {},
    });
  }

  async balance() {
    const payload = await this.request("/api/web/points/v1/balance");
    return payload.data || {};
  }
}

export function dailyClaimState(settingInfo) {
  const claim = settingInfo?.daily_point_claim;
  if (!claim || typeof claim !== "object") {
    return { enabled: false, status: "unknown", points: null };
  }
  return {
    enabled: claim.enabled === true,
    status: String(claim.status || "unknown"),
    points: Number.isFinite(Number(claim.points)) ? Number(claim.points) : null,
    businessDateTimestamp: claim.business_date_timestamp || null,
  };
}
