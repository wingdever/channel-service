"use strict";

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAdminServer } from "@channel-service/admin/server.js";
import { readConfigFile } from "@channel-service/admin/config.js";

function instance(id = "b1") {
  return {
    id,
    platform: {
      basic: { type: "qq", enabled: true },
      credentials: { appId: "a", appSecret: "b" },
      options: { botId: "123", nickname: "bot" },
    },
    consumer: { basic: { enabled: true, servicePort: 18766 } },
  };
}

async function withServer(fn, { config = { channels: [] } } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "admin-server-"));
  const configFile = path.join(dir, "channels.json");
  fs.writeFileSync(configFile, JSON.stringify(config));
  const server = createAdminServer({ configFile, types: ["qq", "feishu", "yunhu"], port: 0, log: () => {} });
  const addr = await server.listen();
  try {
    return await fn(addr, configFile);
  } finally {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("GET /api/config returns config and registered types", async () => {
  await withServer(async (addr) => {
    const body = await (await fetch(`${addr.url}/api/config`)).json();
    assert.deepEqual(body.config, { channels: [] });
    assert.deepEqual(body.types, ["qq", "feishu", "yunhu"]);
  }, { config: { channels: [] } });
});

test("PUT /api/config validates then persists atomically", async () => {
  await withServer(async (addr, configFile) => {
    const good = { channels: [instance()] };
    const saved = await fetch(`${addr.url}/api/config`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(good),
    });
    assert.equal(saved.status, 200);
    assert.deepEqual(readConfigFile(configFile), good);

    const bad = { channels: [{
      id: "BAD ID",
      platform: { basic: { type: "nope" } },
      consumer: { basic: { servicePort: 99999 } },
    }] };
    const rejected = await fetch(`${addr.url}/api/config`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(bad),
    });
    assert.equal(rejected.status, 400);
    assert.deepEqual(readConfigFile(configFile), good, "invalid config must not overwrite the file");
  });
});

test("PUT /api/config preserves runtime-written identity and servicePort", async () => {
  const original = { channels: [instance()] };
  await withServer(async (addr, configFile) => {
    const incoming = { channels: [{
      id: "b1",
      platform: { basic: { type: "qq", enabled: true }, credentials: { appId: "a", appSecret: "b" }, options: { qps: 5 } },
      consumer: { basic: { enabled: true } },
    }] };
    const res = await fetch(`${addr.url}/api/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(incoming),
    });
    assert.equal(res.status, 200);
    const saved = readConfigFile(configFile);
    assert.equal(saved.channels[0].platform.options.botId, "123");
    assert.equal(saved.channels[0].platform.options.nickname, "bot");
    assert.equal(saved.channels[0].platform.options.qps, 5);
    assert.equal(saved.channels[0].consumer.basic.servicePort, 18766);
  }, { config: original });
});

test("POST /api/instances/:id/exposure writes the switch", async () => {
  await withServer(async (addr, configFile) => {
    const res = await fetch(`${addr.url}/api/instances/b1/exposure`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.enabled, false);
    assert.equal(readConfigFile(configFile).channels[0].consumer.basic.enabled, false);
  }, { config: { channels: [instance()] } });
});

test("GET /api/recommend-port returns the first free port in the range", async () => {
  await withServer(async (addr) => {
    const body = await (await fetch(`${addr.url}/api/recommend-port`)).json();
    assert.ok(body.port >= 18766 && body.port <= 18799);
  }, { config: { channels: [] } });
});

test("GET /api/status reports each configured instance", async () => {
  await withServer(async (addr) => {
    const body = await (await fetch(`${addr.url}/api/status`)).json();
    assert.equal(body.instances.length, 1);
    assert.equal(body.instances[0].instanceId, "b1");
    assert.equal(body.instances[0].running, false);
  }, { config: { channels: [instance()] } });
});

test("unknown instance start/stop returns 404", async () => {
  await withServer(async (addr) => {
    for (const action of ["start", "stop"]) {
      const res = await fetch(`${addr.url}/api/instances/ghost/${action}`, {
        method: "POST",
      });
      assert.equal(res.status, 404);
    }
  });
});

test("static UI is served", async () => {
  await withServer(async (addr) => {
    const res = await fetch(`${addr.url}/`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /Channel Service 配置/);
  });
});
