"use strict";

// Delivery filtering: which messages are pushed to the agent over SSE.
// Excluded messages are still written to history (tested via runtime behavior).

import test from "node:test";
import assert from "node:assert/strict";
import { shouldDeliver, normalizeDelivery, DEFAULT_DELIVERY } from "@channel-service/host/delivery.js";

const message = (over = {}) => ({
  instanceId: "bot",
  conversationKey: "C1",
  recvType: "group",
  mentioned: false,
  messages: [{ role: "user", content: "hello" }],
  attachments: [],
  ...over,
});

test("defaults: group @-only, text-only", () => {
  assert.deepEqual(normalizeDelivery().groupAtOnly, true);
  assert.deepEqual(normalizeDelivery().types, ["text"]);
  // private text passes
  assert.equal(shouldDeliver(message({ recvType: "user" })), true);
  // unmentioned group text is suppressed by default
  assert.equal(shouldDeliver(message({ recvType: "group", mentioned: false })), false);
  // @-mentioned group text passes
  assert.equal(shouldDeliver(message({ recvType: "group", mentioned: true })), true);
  // attachment-only is suppressed by default
  assert.equal(shouldDeliver(message({ recvType: "user", messages: [], attachments: [{ url: "x" }] })), false);
});

test("explicit groupAtOnly:false allows all group messages", () => {
  assert.equal(shouldDeliver(message({ recvType: "group", mentioned: false }), { groupAtOnly: false }), true);
});

test("explicit types can include attachments", () => {
  const attachment = message({ recvType: "user", messages: [], attachments: [{ url: "x" }] });
  assert.equal(shouldDeliver(attachment, { types: ["attachment"] }), true);
  assert.equal(shouldDeliver(attachment, { types: ["text", "attachment"] }), true);
  assert.equal(shouldDeliver(attachment, { types: ["text"] }), false);
});

test("enabled:false blocks all delivery", () => {
  assert.equal(shouldDeliver(message({ recvType: "user" }), { enabled: false }), false);
});

test("conversation allow list only pushes listed keys", () => {
  const delivery = { conversations: { mode: "allow", keys: ["C2"] } };
  assert.equal(shouldDeliver(message({ recvType: "user", conversationKey: "C1" }), delivery), false);
  assert.equal(shouldDeliver(message({ recvType: "user", conversationKey: "C2" }), delivery), true);
});

test("conversation deny list blocks listed keys", () => {
  const delivery = { conversations: { mode: "deny", keys: ["C1"] } };
  assert.equal(shouldDeliver(message({ recvType: "user", conversationKey: "C1" }), delivery), false);
  assert.equal(shouldDeliver(message({ recvType: "user", conversationKey: "C2" }), delivery), true);
});

test("rules compose: all must pass", () => {
  const delivery = {
    enabled: true,
    conversations: { mode: "allow", keys: ["C1"] },
    groupAtOnly: true,
    types: ["text"],
  };
  assert.equal(shouldDeliver(message({ conversationKey: "C1", mentioned: true }), delivery), true);
  assert.equal(shouldDeliver(message({ conversationKey: "C2", mentioned: true }), delivery), false);
  assert.equal(shouldDeliver(message({ conversationKey: "C1", mentioned: false }), delivery), false);
});

test("DEFAULT_DELIVERY is immutable", () => {
  assert.equal(Object.isFrozen(DEFAULT_DELIVERY), true);
  assert.equal(Object.isFrozen(DEFAULT_DELIVERY.types), true);
});
