"use strict";

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAdminServer } from "@channel-service/admin/server.js";
import { readConfigFile } from "@channel-service/admin/config.js";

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
    const good = { channels: [{ id: "b1", type: "qq", enabled: true, credentials: {}, options: { servicePort: 18766 } }] };
    const saved = await fetch(`${addr.url}/api/config`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(good),
    });
    assert.equal(saved.status, 200);
    assert.deepEqual(readConfigFile(configFile), good);

    const bad = { channels: [{ id: "BAD ID", type: "nope", options: { servicePort: 99999 } }] };
    const rejected = await fetch(`${addr.url}/api/config`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(bad),
    });
    assert.equal(rejected.status, 400);
    assert.deepEqual(readConfigFile(configFile), good, "invalid config must not overwrite the file");
  });
});

test("GET /api/status reports each configured instance", async () => {
  await withServer(async (addr) => {
    const body = await (await fetch(`${addr.url}/api/status`)).json();
    assert.equal(body.instances.length, 1);
    assert.equal(body.instances[0].instanceId, "b1");
    assert.equal(body.instances[0].running, false);
  }, { config: { channels: [{ id: "b1", type: "qq", enabled: true, options: { servicePort: 18766 } }] } });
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
