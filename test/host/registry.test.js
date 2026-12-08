"use strict";

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import { createChannels, loadConfig } from "@channel-service/host/registry.js";
import { createChannel as createFake, type as fakeType } from "../fake/index.js";

const fakeDriver = { type: fakeType, createChannel: createFake };

test("an enabled instance is built and validated", async () => {
  const channels = await createChannels({
    drivers: [fakeDriver],
    config: { channels: [{ id: "a", type: "fake", enabled: true }] },
  });
  assert.equal(channels.length, 1);
  assert.equal(channels[0].type, "fake");
  assert.equal(channels[0].instanceId, "a");
});

test("disabled instances are skipped without failing", async () => {
  const channels = await createChannels({
    drivers: [fakeDriver],
    config: {
      channels: [
        { id: "on", type: "fake", enabled: true },
        { id: "off", type: "fake", enabled: false },
      ],
    },
  });
  assert.deepEqual(
    channels.map((c) => c.instanceId),
    ["on"]
  );
});

test("an unknown type fails loudly and lists what is registered", async () => {
  await assert.rejects(
    () => createChannels({ drivers: [fakeDriver], config: { channels: [{ id: "x", type: "nope" }] } }),
    /unknown channel type "nope".*registered: fake/
  );
});

test("a platform that is configured but not registered is refused", async () => {
  // The old registry scanned directories, so this could never happen: the
  // driver was loaded because its folder existed. Now the table is explicit and
  // a config/driver mismatch has to fail instead of silently loading an SDK.
  await assert.rejects(
    () =>
      createChannels({
        drivers: [fakeDriver],
        config: { channels: [{ id: "q", type: "qq", enabled: true }] },
      }),
    /unknown channel type "qq"/
  );
});

test("duplicate driver types are refused instead of last-one-wins", async () => {
  await assert.rejects(
    () =>
      createChannels({
        drivers: [fakeDriver, fakeDriver],
        config: { channels: [{ id: "a", type: "fake" }] },
      }),
    /duplicate driver type "fake"/
  );
});

test("a driver may contribute process-level deps lazily", async () => {
  let called = 0;
  const withDeps = {
    type: "fake",
    createChannel: createFake,
    async depsFor({ instance }) {
      called++;
      return { marker: instance.id };
    },
  };
  const channels = await createChannels({
    drivers: [withDeps],
    config: { channels: [{ id: "dep", type: "fake" }] },
  });
  assert.equal(called, 1);
  assert.equal(channels[0].instanceId, "dep");
});

test("only= builds a single instance", async () => {
  const channels = await createChannels({
    drivers: [fakeDriver],
    config: {
      channels: [
        { id: "a", type: "fake" },
        { id: "b", type: "fake" },
      ],
    },
    only: "b",
  });
  assert.deepEqual(channels.map((c) => c.instanceId), ["b"]);
});

test("a missing config file is a configuration error, not an empty service", () => {
  assert.throws(() => loadConfig("/tmp/channel-config-does-not-exist.json"), /channel config not found/);
});

test("credentials can be injected from env instead of disk", () => {
  const file = "/tmp/channel-config-env.json";
  fs.writeFileSync(
    file,
    JSON.stringify({ channels: [{ id: "enva", type: "fake", credentials: { appSecret: "on-disk" } }] })
  );
  process.env.CHANNEL_ENVA_APPSECRET = "from-env";
  try {
    const config = loadConfig(file);
    assert.equal(config.channels[0].credentials.appSecret, "from-env");
  } finally {
    delete process.env.CHANNEL_ENVA_APPSECRET;
    fs.rmSync(file, { force: true });
  }
});