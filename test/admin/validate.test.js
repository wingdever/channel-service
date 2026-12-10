"use strict";

import { test } from "node:test";
import assert from "node:assert/strict";
import { validateConfig } from "@channel-service/admin/validate.js";

const TYPES = ["qq", "feishu", "yunhu"];

function config() {
  return {
    channels: [{
      id: "bot-1",
      platform: {
        basic: { type: "qq", enabled: true },
        credentials: { appId: "a", appSecret: "b" },
        options: {},
      },
      consumer: { basic: { enabled: true, servicePort: 18766 } },
    }],
  };
}

test("valid config passes", () => {
  assert.deepEqual(validateConfig(config(), { types: TYPES }), []);
});

test("credentials may be empty (unconnected state)", () => {
  const value = config();
  value.channels[0].platform.credentials = {};
  assert.deepEqual(validateConfig(value, { types: TYPES }), []);
});

test("rejects malformed config and ids", () => {
  assert.ok(validateConfig({}, { types: TYPES }).length > 0);
  const bad = config();
  bad.channels[0].id = "BAD ID";
  assert.ok(validateConfig(bad, { types: TYPES }).some((p) => p.includes(".id")));
});

test("rejects unknown driver type", () => {
  const bad = config();
  bad.channels[0].platform.basic.type = "telegram";
  assert.ok(validateConfig(bad, { types: TYPES }).some((p) => p.includes(".type")));
});

test("rejects duplicate ids and clashing ports", () => {
  const dup = { channels: [config().channels[0], config().channels[0]] };
  const problems = validateConfig(dup, { types: TYPES });
  assert.ok(problems.some((p) => p.includes("duplicated")));
  assert.ok(problems.some((p) => p.includes("clashes")));
});

test("rejects out-of-range ports and wrong credential types", () => {
  const badPort = config();
  badPort.channels[0].consumer.basic.servicePort = 70000;
  assert.ok(validateConfig(badPort, { types: TYPES }).some((p) => p.includes("servicePort")));
  const badCred = config();
  badCred.channels[0].platform.credentials.appId = 123;
  assert.ok(validateConfig(badCred, { types: TYPES }).some((p) => p.includes("credentials.appId")));
});

test("accepts a valid delivery config and rejects malformed fields", () => {
  const good = config();
  good.channels[0].consumer.delivery = {
    enabled: true,
    conversations: { mode: "allow", keys: ["C1"] },
    groupAtOnly: true,
    types: ["text", "attachment"],
  };
  assert.deepEqual(validateConfig(good, { types: TYPES }), []);

  const bad = config();
  bad.channels[0].consumer.delivery = {
    conversations: { mode: "maybe" },
    types: ["video"],
  };
  const problems = validateConfig(bad, { types: TYPES });
  assert.ok(problems.some((p) => p.includes("conversations.mode")));
  assert.ok(problems.some((p) => p.includes("delivery.types")));
});

test("consumer may be absent for a pure-ingest instance", () => {
  const value = config();
  delete value.channels[0].consumer;
  assert.deepEqual(validateConfig(value, { types: TYPES }), []);
});

test("botId is not a QQ credential field", () => {
  const bad = config();
  bad.channels[0].platform.credentials.botId = "123";
  assert.ok(validateConfig(bad, { types: TYPES }).some((p) => p.includes("credentials.botId")));
});
