import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { sendHermesWebhook, signHermesV2 } from "../lib/hermes-webhook.mjs";

test("Hermes V2 signed webhook sends a payload-level event_type and verifies delivery acknowledgement", async () => {
  let sent;
  const payload = { title: "小浣熊每日积分", status: "claimed", ok: true, date: "2026-12-26", granted_points: 300, available_points: 11863, text: "已领取 300 积分" };
  const result = await sendHermesWebhook("http://172.17.0.3:8644/webhooks/raccoon-checkin", payload, {
    secret: "a".repeat(54), now: () => 1790000000123,
    fetchImpl: async (url, opts) => { sent = { url, opts }; return { ok: true, status: 200, json: async () => ({ status: "delivered", delivery_id: opts.headers["x-github-delivery"] }) }; },
  });
  assert.equal(result.sent, true);
  assert.equal(sent.opts.headers["x-webhook-timestamp"], "1790000000");
  assert.equal(sent.opts.headers["x-webhook-signature-v2"], createHmac("sha256", "a".repeat(54)).update("1790000000." + sent.opts.body).digest("hex"));
  assert.equal(sent.opts.headers["x-github-event"], "raccoon_checkin");
  assert.equal(sent.opts.headers["x-hub-signature-256"], undefined);
  assert.equal(JSON.parse(sent.opts.body).event_type, "raccoon_checkin");
  assert.equal(JSON.parse(sent.opts.body).granted_points, 300);
  assert.equal(signHermesV2("a".repeat(54), "1", "{}"), createHmac("sha256", "a".repeat(54)).update("1.{}").digest("hex"));
});

test("Hermes sender fails closed on remote errors, missing ack, insecure URL or missing secret", async () => {
  const payload = { status: "failed", ok: false, text: "正文" };
  const settings = { secret: "a".repeat(54) };
  assert.equal((await sendHermesWebhook("https://notes.example/hook", payload, { ...settings, fetchImpl: async () => ({ ok: false, status: 502 }) })).sent, false);
  assert.equal((await sendHermesWebhook("https://notes.example/hook", payload, { ...settings, fetchImpl: async () => ({ ok: true, status: 200, text: async () => "ok" }) })).sent, false);
  assert.equal((await sendHermesWebhook("http://notes.example/hook", payload, settings)).sent, false);
  assert.equal((await sendHermesWebhook("https://notes.example/hook", payload, { secret: "short" })).sent, false);
});
