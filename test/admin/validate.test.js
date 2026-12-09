"use strict";

import { test } from "node:test";
import assert from "node:assert/strict";
import { validateConfig } from "@channel-service/admin/validate.js";

const TYPES = ["qq", "feishu", "yunhu"];

function config(overrides = {}) {
  return {
    channels: [{
      id: "bot-1", type: "qq", enabled: true,
      credentials: { appId: "a", appSecret: "b" },
      options: { servicePort: 18766 },
      ...overrides,
    }],
  };
}

test("valid config passes", () => {
  assert.deepEqual(validateConfig(config(), { types: TYPES }), []);
});

test("credentials may be empty (unconnected state)", () => {
  assert.deepEqual(validateConfig(config({ credentials: {} }), { types: TYPES }), []);
});

test("rejects malformed config and ids", () => {
  assert.ok(validateConfig({}, { types: TYPES }).length > 0);
  assert.ok(validateConfig(config({ id: "BAD ID" }), { types: TYPES }).some((p) => p.includes(".id")));
});

test("rejects unknown driver type", () => {
  assert.ok(validateConfig(config({ type: "telegram" }), { types: TYPES }).some((p) => p.includes(".type")));
});

test("rejects duplicate ids and clashing ports", () => {
  const dup = { channels: [config().channels[0], config().channels[0]] };
  const problems = validateConfig(dup, { types: TYPES });
  assert.ok(problems.some((p) => p.includes("duplicated")));
  assert.ok(problems.some((p) => p.includes("clashes")));
});

test("rejects out-of-range ports and wrong credential types", () => {
  assert.ok(validateConfig(config({ options: { servicePort: 70000 } }), { types: TYPES }).some((p) => p.includes("servicePort")));
  assert.ok(validateConfig(config({ credentials: { appId: 123 } }), { types: TYPES }).some((p) => p.includes("credentials.appId")));
});

test("accepts a valid delivery config and rejects malformed fields", () => {
  const good = config({
    options: {
      servicePort: 18766,
      delivery: {
        enabled: true,
        conversations: { mode: "allow", keys: ["C1"] },
        groupAtOnly: true,
        types: ["text", "attachment"],
      },
    },
  });
  assert.deepEqual(validateConfig(good, { types: TYPES }), []);

  const bad = config({
    options: { delivery: { conversations: { mode: "maybe" }, types: ["video"] } },
  });
  const problems = validateConfig(bad, { types: TYPES });
  assert.ok(problems.some((p) => p.includes("conversations.mode")));
  assert.ok(problems.some((p) => p.includes("delivery.types")));
});
