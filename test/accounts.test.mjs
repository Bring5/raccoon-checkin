import test from "node:test";
import assert from "node:assert/strict";
import { parseAccounts } from "../lib/accounts.mjs";

test("parseAccounts 回退单账号", () => {
  const accounts = parseAccounts({ XHX_TOKEN: "Bearer token-a" });
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0].name, "默认账号");
  assert.equal(accounts[0].token, "token-a");
});

test("parseAccounts 支持 JSON 数组、字符串和对象", () => {
  const accounts = parseAccounts({
    XHX_ACCOUNTS: JSON.stringify([
      "token-a",
      { name: "账号B", token: "Bearer token-b", refreshToken: "refresh-b" },
    ]),
  });
  assert.deepEqual(
    accounts.map((account) => account.name),
    ["账号1", "账号B"],
  );
  assert.equal(accounts[1].token, "token-b");
  assert.equal(accounts[1].refreshToken, "refresh-b");
});

test("parseAccounts 对重复 token、空数组和坏 JSON 报错", () => {
  assert.throws(
    () => parseAccounts({ XHX_ACCOUNTS: JSON.stringify(["a", "a"]) }),
    /重复 token/,
  );
  assert.throws(() => parseAccounts({ XHX_ACCOUNTS: "[]" }), /非空 JSON 数组/);
  assert.throws(() => parseAccounts({ XHX_ACCOUNTS: "not-json" }), /不是合法 JSON/);
  assert.throws(() => parseAccounts({}), /缺少 XHX_ACCOUNTS/);
});

test("parseAccounts 对对象数组中的空 token 报错", () => {
  assert.throws(
    () => parseAccounts({ XHX_ACCOUNTS: JSON.stringify([{ name: "空的" }]) }),
    /缺少 token/,
  );
});
