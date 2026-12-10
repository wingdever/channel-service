"use strict";

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  readConfigFile,
  writeConfigFile,
  normalizeInstances,
  migrateConfig,
  recommendServicePort,
  resolveServicePort,
  recordServicePort,
  recordPlatformInfo,
  recordExposure,
} from "@channel-service/admin/config.js";

function tempConfig(rows) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "service-port-"));
  const file = path.join(dir, "channels.json");
  writeConfigFile(file, { channels: rows });
  return { dir, file };
}

function instance(id, port, extra = {}) {
  return {
    id,
    platform: {
      basic: { type: "qq", enabled: true },
      credentials: { appId: "a", appSecret: "b" },
      options: {},
    },
    consumer: port === null ? { basic: { enabled: false } } : { basic: { enabled: true, servicePort: port } },
    ...extra,
  };
}

test("resolveServicePort: instance env > global env > consumer config > 0", () => {
  const value = normalizeInstances({ channels: [instance("qq-a", 18766)] })[0];
  assert.equal(resolveServicePort(value, {}), 18766);
  assert.equal(resolveServicePort(value, { CHANNEL_SERVICE_PORT: "19000" }), 19000);
  assert.equal(resolveServicePort(value, { CHANNEL_QQ_A_SERVICE_PORT: "19100" }), 19100);
  assert.equal(resolveServicePort(normalizeInstances({ channels: [instance("qq-b", 0)] })[0], {}), 0);
  assert.throws(() => resolveServicePort(normalizeInstances({ channels: [instance("x", -1)] })[0], {}), /invalid service port/);
});

test("recordServicePort writes consumer.basic.servicePort and is reused", () => {
  const { dir, file } = tempConfig([
    { ...instance("qq-a", 0), consumer: { basic: { enabled: true } } },
    instance("qq-b", 18766),
  ]);
  try {
    assert.equal(recordServicePort(file, "qq-a", 42000), true);
    const saved = readConfigFile(file);
    assert.equal(saved.channels[0].consumer.basic.servicePort, 42000);
    assert.equal(saved.channels[1].consumer.basic.servicePort, 18766);
    assert.equal(resolveServicePort(normalizeInstances(saved)[0], {}), 42000);

    assert.equal(recordServicePort(file, "qq-a", 43000), false, "a configured port wins");
    assert.equal(recordServicePort(file, "ghost", 43000), false);
    assert.equal(recordServicePort(file, "qq-a", 0), false);
    assert.equal(readConfigFile(file).channels[0].consumer.basic.servicePort, 42000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("recordPlatformInfo writes bot identity only when it changed", () => {
  const { dir, file } = tempConfig([instance("qq-a", 18766)]);
  try {
    assert.equal(recordPlatformInfo(file, "qq-a", { botId: "123", nickname: "alice" }), true);
    assert.equal(recordPlatformInfo(file, "qq-a", { botId: "123", nickname: "alice" }), false);
    const saved = readConfigFile(file);
    assert.equal(saved.channels[0].platform.options.botId, "123");
    assert.equal(saved.channels[0].platform.options.nickname, "alice");
    assert.equal(saved.channels[0].consumer.basic.servicePort, 18766);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("recordExposure writes only the switch and keeps the port", () => {
  const { dir, file } = tempConfig([instance("qq-a", 18766)]);
  try {
    const consumer = recordExposure(file, "qq-a", false);
    assert.equal(consumer.basic.enabled, false);
    assert.equal(consumer.basic.servicePort, 18766);
    assert.equal(recordExposure(file, "qq-a", true).basic.enabled, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("normalizeInstances exposes flat driver shape plus consumer", () => {
  const value = normalizeInstances({ channels: [{
    id: "qq-a",
    platform: {
      basic: { type: "qq", enabled: true },
      credentials: { appId: "a" },
      options: { botId: "123", qps: 3 },
    },
    consumer: { basic: { enabled: false, servicePort: 18766 } },
  }] })[0];
  assert.equal(value.type, "qq");
  assert.equal(value.botId, "123");
  assert.equal(value.options.qps, 3);
  assert.equal(value.consumer.enabled, false);
});

test("migrateConfig maps flat instances to nested platform and consumer", () => {
  const migrated = migrateConfig({ channels: [{
    id: "qq-a", type: "qq", enabled: true,
    credentials: { appId: "a", appSecret: "b", botId: "123" },
    options: { intents: 33554432, qps: 3, servicePort: 18766, delivery: { enabled: false } },
  }] });
  const row = migrated.channels[0];
  assert.equal(row.platform.basic.type, "qq");
  assert.equal(row.platform.basic.enabled, true);
  assert.equal(row.platform.options.botId, "123");
  assert.deepEqual(row.platform.credentials, { appId: "a", appSecret: "b" });
  assert.equal(row.platform.options.intents, 33554432);
  assert.equal(row.consumer.basic.servicePort, 18766);
  assert.equal(row.consumer.delivery.enabled, false);
});

test("recommendServicePort skips claimed ports in the range", async () => {
  const port = await recommendServicePort({ channels: [instance("qq-a", 18766), instance("qq-b", 18767)] });
  assert.equal(port, 18768);
});
