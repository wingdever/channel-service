"use strict";

// Read-only history views for the agent's manual chat UI.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createChannelCallback } from "@channel-service/host/callback.js";
import { createChannelHistory } from "@channel-service/host/history/index.js";
import { createSqliteAdapter } from "@channel-service/host/history/sqlite-adapter.js";

// conversations() relies on SQL GROUP BY, so these tests use a real SQLite db
// rather than the SQL-less memory adapter.
async function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "history-views-"));
  const db = await createSqliteAdapter({ file: path.join(dir, "history.db") });
  const history = createChannelHistory({ db });
  await history.append({ eventId: "e1", instanceId: "bot", conversationKey: "C1", senderId: "U-1", recvType: "user", messages: [{ role: "user", content: "hi" }] });
  await history.append({ eventId: "e2", instanceId: "bot", conversationKey: "C1", messages: [{ role: "user", content: "again" }] });
  await history.append({ eventId: "e3", instanceId: "bot", conversationKey: "C2", messages: [{ role: "user", content: "other" }] });
  await history.append({ eventId: "e4", instanceId: "other", conversationKey: "CX", messages: [] });
  return { history, cleanup: () => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test("conversations aggregates conversation keys per instance", async () => {
  const { history, cleanup } = await fixture();
  try {
    const rows = await history.conversations("bot");
    assert.equal(rows.length, 2);
    assert.ok(rows.every((row) => row.count >= 1 && row.lastAt));
    const c1 = rows.find((row) => row.conversationKey === "C1");
    assert.equal(c1.count, 2);
    assert.equal(c1.lastMessage, "again");
    assert.deepEqual(rows.map((row) => row.conversationKey).sort(), ["C1", "C2"]);
    assert.deepEqual(await history.conversations("nobody"), []);
  } finally {
    cleanup();
  }
});

test("conversations and history endpoints are gated by token and return rows", async () => {
  const { history, cleanup } = await fixture();
  const callback = createChannelCallback({
    lookupChannel: () => ({ type: "qq", instanceId: "bot", async project() {} }),
    token: "secret",
    getConversations: (id) => history.conversations(id),
    getHistory: (id, key) => history.forConversation(id, key),
    log: () => {},
  });
  const addr = await callback.listen();
  try {
    const base = addr.url;
    const noToken = await fetch(`${base}/conversations?instanceId=bot`);
    assert.equal(noToken.status, 401);

    const convRes = await fetch(`${base}/conversations?instanceId=bot`, {
      headers: { Authorization: "Bearer secret" },
    });
    assert.equal(convRes.status, 200);
    const convBody = await convRes.json();
    assert.equal(convBody.ok, true);
    assert.equal(convBody.rows.length, 2);
    const c1 = convBody.rows.find((row) => row.conversationKey === "C1");
    assert.equal(c1.senderId, "U-1");
    assert.equal(c1.recvType, "user");

    const histRes = await fetch(`${base}/history?instanceId=bot&conversationKey=C1`, {
      headers: { Authorization: "Bearer secret" },
    });
    const histBody = await histRes.json();
    assert.equal(histBody.ok, true);
    assert.equal(histBody.rows.length, 2);
    assert.equal(histBody.rows[0].messages[0].content, "hi");

    const missing = await fetch(`${base}/conversations`, {
      headers: { Authorization: "Bearer secret" },
    });
    assert.equal(missing.status, 400);
  } finally {
    await callback.close();
    cleanup();
  }
});
