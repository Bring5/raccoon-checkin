import { stripBearer } from "./token.mjs";

const DEFAULT_ACCOUNT_NAME = "默认账号";

function accountName(value, index) {
  const name = String(value ?? "").trim().slice(0, 40);
  return name || `账号${index + 1}`;
}

/**
 * 读取多账号配置。
 *
 * 优先使用 XHX_ACCOUNTS（JSON 数组），没有配置时回退到单账号 XHX_TOKEN。
 * 支持数组元素为字符串（纯 token）或对象：
 *   { "name": "账号A", "token": "eyJ...", "refreshToken": "..." }
 */
export function parseAccounts(env = process.env) {
  const raw = String(env.XHX_ACCOUNTS || "").trim();
  let entries;

  if (raw) {
    try {
      entries = JSON.parse(raw);
    } catch {
      throw new Error(
        "XHX_ACCOUNTS 不是合法 JSON。应为数组，例如 " +
          '[{"name":"账号A","token":"eyJ..."},{"name":"账号B","token":"eyJ..."}]',
      );
    }
    if (!Array.isArray(entries) && Array.isArray(entries?.accounts)) {
      entries = entries.accounts;
    }
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new Error("XHX_ACCOUNTS 必须是非空 JSON 数组。");
    }
  } else {
    const token = stripBearer(env.XHX_TOKEN);
    if (!token) {
      throw new Error(
        "缺少 XHX_ACCOUNTS（多账号）或 XHX_TOKEN（单账号）。请按 README 配置仓库 Secret。",
      );
    }
    return [
      {
        name: String(env.XHX_ACCOUNT_NAME || "").trim().slice(0, 40) || DEFAULT_ACCOUNT_NAME,
        token,
        refreshToken: stripBearer(env.XHX_REFRESH_TOKEN),
      },
    ];
  }

  const seenTokens = new Set();
  const nameCounts = new Map();
  return entries.map((entry, index) => {
    let name;
    let token;
    let refreshToken;

    if (typeof entry === "string") {
      name = accountName(null, index);
      token = entry;
    } else if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      name = accountName(entry.name, index);
      token =
        entry.token ??
        entry.accessToken ??
        entry.access_token ??
        entry.xhx_token ??
        "";
      refreshToken = entry.refreshToken ?? entry.refresh_token ?? "";
    } else {
      throw new Error(`XHX_ACCOUNTS 第 ${index + 1} 项格式不对：应为 token 字符串或对象。`);
    }

    token = stripBearer(token);
    refreshToken = stripBearer(refreshToken);
    if (!token) {
      throw new Error(`XHX_ACCOUNTS 第 ${index + 1} 项缺少 token。`);
    }
    if (seenTokens.has(token)) {
      throw new Error(`XHX_ACCOUNTS 中存在重复 token（第 ${index + 1} 项），请检查。`);
    }
    seenTokens.add(token);

    const count = (nameCounts.get(name) || 0) + 1;
    nameCounts.set(name, count);
    if (count > 1) name = `${name} #${count}`;

    return { name, token, refreshToken };
  });
}
