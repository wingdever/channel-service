"use strict";

// Decides which inbound messages are pushed to the agent over SSE. Messages
// excluded here are still written to history and remain available through
// /history — this only controls the live push, not storage.
//
// Config lives at options.delivery in channels.json:
//   { enabled: bool, conversations: { mode: "allow"|"deny", keys: string[] },
//     groupAtOnly: bool, types: ("text"|"attachment")[] }
//
// Defaults are conservative: groups only push @-mentions, and only text is
// pushed (bare attachments stay in history for on-demand reads).

export const DEFAULT_DELIVERY = Object.freeze({
  enabled: true,
  groupAtOnly: true,
  types: Object.freeze(["text"]),
});

export function normalizeDelivery(delivery = null) {
  if (!delivery) return DEFAULT_DELIVERY;
  return {
    enabled: delivery.enabled !== false,
    conversations: delivery.conversations || null,
    groupAtOnly: delivery.groupAtOnly !== false,
    types: Array.isArray(delivery.types) ? delivery.types : DEFAULT_DELIVERY.types,
  };
}

export function shouldDeliver(message, delivery = null) {
  const config = normalizeDelivery(delivery);
  if (!config.enabled) return false;

  const conv = config.conversations;
  if (conv && Array.isArray(conv.keys) && conv.keys.length) {
    const key = String(message.conversationKey || "");
    const listed = conv.keys.includes(key);
    if (conv.mode === "deny" ? listed : !listed) return false;
  }

  if (config.groupAtOnly && message.recvType === "group" && message.mentioned !== true) {
    return false;
  }

  const hasText = Array.isArray(message.messages)
    && message.messages.some((m) => m && String(m.content || "").trim());
  const hasAttachment = Array.isArray(message.attachments) && message.attachments.length > 0;
  const wantedText = config.types.includes("text") && hasText;
  const wantedAttachment = config.types.includes("attachment") && hasAttachment;
  if (!wantedText && !wantedAttachment) return false;

  return true;
}

export default { DEFAULT_DELIVERY, normalizeDelivery, shouldDeliver };
