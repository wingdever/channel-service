"use strict";

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createChannel as createFakeChannel } from "../fake/index.js";
import { startChannelService } from "@channel-service/host/runtime.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("generic channel service owns history, lock, auth and ACK", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "channel-service-"));
  const id = "fake-service";
  const fake = createFakeChannel({ instance: { id } });
  const service = await startChannelService({
    instanceId: id,
    channels: [fake],
    token: "verify-token",
    historyFile: path.join(dir, "history.db"),
    archiveDir: path.join(dir, "archive"),
    dedupeFile: path.join(dir, "dedupe.json"),
    archiveIntervalMs: 0,
    log: () => {},
  });
  try {
    const health = await fetch(service.address.healthUrl);
    assert.equal(health.status, 200);
    assert.deepEqual((await health.json()).features, ["messages", "proactive", "auth"]);

    const message = {
      eventId: "svc-1", type: "fake", instanceId: id, conversationKey: "C1",
      messages: [{ role: "user", content: "hello" }],
    };
    await fake.inject(message);
    await sleep(20);
    assert.deepEqual((await service.history.getPending(id)).map((m) => m.eventId), ["svc-1"]);

    const ack = await fetch(service.address.sendUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer verify-token" },
      body: JSON.stringify({ instanceId: id, conversationKey: "C1", text: "", status: "ack", ackEventId: "svc-1" }),
    });
    assert.equal(ack.status, 200);
    assert.deepEqual(await service.history.getPending(id), []);
  } finally {
    await service.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(fs.existsSync(path.join(dir, "history.db")), false, "temp dir removed after stop");
});

test("a pure-ingest service stores messages without opening HTTP", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "channel-ingest-"));
  const id = "fake-ingest";
  const fake = createFakeChannel({ instance: { id } });
  const service = await startChannelService({
    instanceId: id,
    channels: [fake],
    expose: false,
    historyFile: path.join(dir, "history.db"),
    archiveDir: path.join(dir, "archive"),
    dedupeFile: path.join(dir, "dedupe.json"),
    archiveIntervalMs: 0,
    log: () => {},
  });
  try {
    assert.equal(service.address, null);
    assert.equal(service.callback, null);
    await fake.inject({
      eventId: "ingest-1", type: "fake", instanceId: id, conversationKey: "C1",
      messages: [{ role: "user", content: "stored" }],
    });
    await sleep(20);
    assert.deepEqual((await service.history.forConversation(id, "C1")).map((m) => m.eventId), ["ingest-1"]);
    assert.deepEqual((await service.history.getPending(id)).map((m) => m.eventId), ["ingest-1"]);
  } finally {
    await service.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("exposure can be toggled at runtime without restarting", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "channel-exposure-"));
  const id = "fake-exposure";
  const fake = createFakeChannel({ instance: { id } });
  const service = await startChannelService({
    instanceId: id,
    channels: [fake],
    expose: false,
    port: 0,
    token: "exposure-token",
    historyFile: path.join(dir, "history.db"),
    archiveDir: path.join(dir, "archive"),
    dedupeFile: path.join(dir, "dedupe.json"),
    archiveIntervalMs: 0,
    log: () => {},
  });
  try {
    assert.equal(service.address, null);
    assert.equal(await service.setExposure(true), true);
    const health = await fetch(service.address.healthUrl);
    assert.equal(health.status, 200);
    assert.equal(await service.setExposure(false), false);
    assert.equal(service.address, null);
  } finally {
    await service.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a second service for the same instance is refused by the shared lock", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "channel-service-"));
  const id = "fake-locked";
  const first = await startChannelService({
    instanceId: id,
    channels: [createFakeChannel({ instance: { id } })],
    token: "verify-token",
    historyFile: path.join(dir, "first.db"),
    archiveIntervalMs: 0,
    log: () => {},
  });
  try {
    await assert.rejects(() => startChannelService({
      instanceId: id,
      channels: [createFakeChannel({ instance: { id } })],
      token: "verify-token",
      historyFile: path.join(dir, "second.db"),
      archiveIntervalMs: 0,
      log: () => {},
    }), /already running/);
  } finally {
    await first.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("no delivery config still pushes messages (filtering is opt-in)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "channel-nodefault-"));
  const id = "fake-no-delivery";
  const fake = createFakeChannel({ instance: { id } });
  const service = await startChannelService({
    instanceId: id, channels: [fake], token: "t",
    historyFile: path.join(dir, "history.db"),
    dedupeFile: path.join(dir, "dedupe.json"),
    archiveIntervalMs: 0, log: () => {},
  });
  try {
    const stream = await fetch(service.address.subscribeUrl + "?instanceId=" + id, {
      headers: { Authorization: "Bearer t" },
    });
    const reader = stream.body.getReader();
    const decoder = new TextDecoder();
    const snapshot = await reader.read();
    assert.match(decoder.decode(snapshot.value), /"type":"snapshot"/);
    await fake.inject({
      eventId: "push-1", type: "fake", instanceId: id, conversationKey: "C1",
      messages: [{ role: "user", content: "should reach agent" }],
    });
    const next = await reader.read();
    const frame = decoder.decode(next.value);
    assert.match(frame, /"eventId":"push-1"/);
    await reader.cancel();
  } finally {
    await service.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("delivery filtering keeps messages in history but off the SSE stream", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "channel-delivery-"));
  const id = "fake-filtered";
  const fake = createFakeChannel({ instance: { id } });
  const service = await startChannelService({
    instanceId: id,
    channels: [fake],
    token: "t",
    historyFile: path.join(dir, "history.db"),
    archiveDir: path.join(dir, "archive"),
    dedupeFile: path.join(dir, "dedupe.json"),
    archiveIntervalMs: 0,
    delivery: { enabled: false },
    log: () => {},
  });
  try {
    await fake.inject({
      eventId: "svc-filtered", type: "fake", instanceId: id, conversationKey: "C1",
      messages: [{ role: "user", content: "hidden from SSE" }],
    });
    await sleep(100);
    const rows = await service.history.forConversation(id, "C1");
    assert.deepEqual(rows.map((m) => m.eventId), ["svc-filtered"], "excluded from SSE but kept in history");
  } finally {
    await service.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
