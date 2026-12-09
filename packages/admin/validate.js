"use strict";

// Pre-write validation for channels.json. The goal is to surface mistakes at
// save time (bad id, unknown driver, port clash) rather than at the next start.
// Credentials are intentionally allowed to be empty: a configured-but-unconnected
// instance is a legitimate state, and each driver's check() reports it at start.

const ID_PATTERN = /^[a-z][a-z0-9._-]*$/i;
const CREDENTIAL_FIELDS = {
  qq: ["appId", "appSecret", "botId"],
  feishu: ["appId", "appSecret"],
  yunhu: ["botId", "token"],
};

export function validateConfig(config, { types = [] } = {}) {
  const problems = [];
  if (!config || typeof config !== "object" || !Array.isArray(config.channels)) {
    return ["config must be an object with a channels array"];
  }

  const ids = new Set();
  const ports = new Map();
  config.channels.forEach((row, index) => {
    const at = `channels[${index}]`;
    if (!row || typeof row !== "object") { problems.push(`${at} must be an object`); return; }

    const id = String(row.id || "");
    if (!ID_PATTERN.test(id)) problems.push(`${at}.id must match ${ID_PATTERN}`);
    if (ids.has(id)) problems.push(`${at}.id "${id}" is duplicated`);
    ids.add(id);

    if (!row.type || (types.length && !types.includes(row.type))) {
      problems.push(`${at}.type "${row.type}" is not a registered driver (${types.join(", ")})`);
    }
    if (row.enabled !== undefined && typeof row.enabled !== "boolean") {
      problems.push(`${at}.enabled must be a boolean`);
    }

    const cred = row.credentials;
    if (cred !== undefined && (typeof cred !== "object" || cred === null || Array.isArray(cred))) {
      problems.push(`${at}.credentials must be an object`);
    } else if (cred) {
      const allowed = CREDENTIAL_FIELDS[row.type] || [];
      for (const key of Object.keys(cred)) {
        if (allowed.length && !allowed.includes(key)) problems.push(`${at}.credentials.${key} is unknown for ${row.type}`);
        if (cred[key] != null && typeof cred[key] !== "string") problems.push(`${at}.credentials.${key} must be a string`);
      }
    }

    const options = row.options;
    if (options !== undefined && (typeof options !== "object" || options === null || Array.isArray(options))) {
      problems.push(`${at}.options must be an object`);
    } else if (options) {
      const port = options.servicePort;
      if (port !== undefined && port !== null && port !== "") {
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
          problems.push(`${at}.options.servicePort must be an integer 1-65535`);
        } else if (ports.has(port)) {
          problems.push(`${at}.options.servicePort ${port} clashes with "${ports.get(port)}"`);
        } else {
          ports.set(port, id);
        }
      }
      for (const key of Object.keys(options)) {
        if (key === "delivery") continue; // validated separately below
        const value = options[key];
        if (value != null && typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
          problems.push(`${at}.options.${key} must be a scalar`);
        }
      }

      const delivery = options.delivery;
      if (delivery != null && (typeof delivery !== "object" || Array.isArray(delivery))) {
        problems.push(`${at}.options.delivery must be an object`);
      } else if (delivery) {
        if (delivery.enabled !== undefined && typeof delivery.enabled !== "boolean") {
          problems.push(`${at}.options.delivery.enabled must be a boolean`);
        }
        if (delivery.groupAtOnly !== undefined && typeof delivery.groupAtOnly !== "boolean") {
          problems.push(`${at}.options.delivery.groupAtOnly must be a boolean`);
        }
        const conversations = delivery.conversations;
        if (conversations != null && (typeof conversations !== "object" || Array.isArray(conversations))) {
          problems.push(`${at}.options.delivery.conversations must be an object`);
        } else if (conversations) {
          if (conversations.mode !== undefined && !["allow", "deny"].includes(conversations.mode)) {
            problems.push(`${at}.options.delivery.conversations.mode must be allow or deny`);
          }
          if (conversations.keys !== undefined && (!Array.isArray(conversations.keys) || conversations.keys.some((k) => typeof k !== "string"))) {
            problems.push(`${at}.options.delivery.conversations.keys must be an array of strings`);
          }
        }
        if (delivery.types !== undefined && (!Array.isArray(delivery.types) || delivery.types.some((t) => !["text", "attachment"].includes(t)))) {
          problems.push(`${at}.options.delivery.types must contain only text or attachment`);
        }
      }
    }
  });

  return problems;
}

export { ID_PATTERN, CREDENTIAL_FIELDS };
export default { validateConfig, ID_PATTERN, CREDENTIAL_FIELDS };
