import test from "node:test";
import assert from "node:assert/strict";
import { decodeJwt, stripBearer, tokenInfo, refreshAccessToken } from "../lib/token.mjs";

function makeJwt(payload) {
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none", typ: "JWT" })}.${encode(payload)}.sig`;
}

test("stripBearer 去前缀与空白", () => {
  assert.equal(stripBearer("Bearer abc.def.ghi"), "abc.def.ghi");
  assert.equal(stripBearer("  abc.def.ghi \n"), "abc.def.ghi");
  assert.equal(stripBearer("bearer x"), "x");
  assert.equal(stripBearer(undefined), "");
});

test("decodeJwt 解出 payload，垃圾 token 返回 null", () => {
  const token = makeJwt({ sub: "u1", exp: 2000000000 });
  assert.equal(decodeJwt(token).sub, "u1");
  assert.equal(decodeJwt("not-a-jwt"), null);
  assert.equal(decodeJwt("a.b"), null);
});

test("tokenInfo 计算到期状态", () => {
  const now = 1_700_000_000_000;
  const token = makeJwt({ exp: Math.floor(now / 1000) + 86400 });
  const info = tokenInfo(token, now);
  assert.equal(info.validJwt, true);
  assert.equal(info.expired, false);
  assert.equal(info.daysLeft, 1);

  const expired = tokenInfo(makeJwt({ exp: Math.floor(now / 1000) - 1 }), now);
  assert.equal(expired.expired, true);
  assert.equal(expired.daysLeft, 0);
  assert.equal(tokenInfo("opaque-token", now).validJwt, false);
});

test("refreshAccessToken 解析 snake_case 响应", async () => {
  const response = {
    ok: true,
    status: 200,
    statusText: "OK",
    text: async () =>
      JSON.stringify({
        code: 0,
        data: { access_token: "new-access", refresh_token: "new-refresh" },
      }),
  };
  const calls = [];
  const result = await refreshAccessToken({
    refreshToken: "old",
    origin: "https://xiaohuanxiong.com",
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return response;
    },
  });
  assert.equal(result.accessToken, "new-access");
  assert.equal(result.refreshToken, "new-refresh");
  assert.match(calls[0].url, /\/api\/web\/auth\/v1\/refresh$/);
  assert.equal(JSON.parse(calls[0].options.body).refresh_token, "old");
});

test("refreshAccessToken 对失败状态抛错", async () => {
  await assert.rejects(
    () =>
      refreshAccessToken({
        refreshToken: "old",
        fetchImpl: async () => ({
          ok: false,
          status: 401,
          statusText: "Unauthorized",
          text: async () => JSON.stringify({ message: "refresh token expired" }),
        }),
      }),
    /刷新登录态失败/,
  );
});
