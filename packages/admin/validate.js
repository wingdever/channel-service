"use strict";

// Pre-write validation for channels.json. Each row has platform.basic,
// platform.credentials, platform.options, consumer.basic and consumer.delivery.
// Credentials may be empty: a configured-but-unconnected instance is a
// legitimate state, and each driver's check() reports the gap at start.

const ID_PATTERN = /^[a-z][a-z0-9._-]*$/i;
const CREDENTIAL_FIELDS = {
  qq: ["appId", "appSecret"],
  feishu: ["appId", "appSecret"],
  yunhu: ["botId", "token"],
};
const PLATFORM_SCALARS = ["qps", "intents", "throttleMs", "mode"];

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

    const platform = row.platform;
    if (!platform || typeof platform !== "object" || Array.isArray(platform)) {
      problems.push(`${at}.platform must be an object`);
      return;
    }
    const basic = platform.basic;
    if (!basic || typeof basic !== "object" || Array.isArray(basic)) {
      problems.push(`${at}.platform.basic must be an object`);
    } else {
      if (!basic.type || (types.length && !types.includes(basic.type))) {
        problems.push(`${at}.platform.basic.type "${basic.type}" is not a registered driver (${types.join(", ")})`);
      }
      if (basic.enabled !== undefined && typeof basic.enabled !== "boolean") {
        problems.push(`${at}.platform.basic.enabled must be a boolean`);
      }
    }

    const options = platform.options;
    if (options === undefined) {
      // optional
    } else if (!options || typeof options !== "object" || Array.isArray(options)) {
      problems.push(`${at}.platform.options must be an object`);
    } else {
      for (const key of ["botId", "nickname", ...PLATFORM_SCALARS]) {
        const value = options[key];
        if (value !== undefined && value !== null && typeof value !== "string" && typeof value !== "number") {
          problems.push(`${at}.platform.options.${key} must be a scalar`);
        }
      }
    }

    const cred = platform.credentials;
    if (cred !== undefined && (typeof cred !== "object" || cred === null || Array.isArray(cred))) {
      problems.push(`${at}.platform.credentials must be an object`);
    } else if (cred) {
      const allowed = CREDENTIAL_FIELDS[basic && basic.type] || [];
      for (const key of Object.keys(cred)) {
        if (allowed.length && !allowed.includes(key)) problems.push(`${at}.platform.credentials.${key} is unknown for ${basic && basic.type}`);
        if (cred[key] != null && typeof cred[key] !== "string") problems.push(`${at}.platform.credentials.${key} must be a string`);
      }
    }

    const consumer = row.consumer;
    if (consumer === undefined) return;
    if (typeof consumer !== "object" || consumer === null || Array.isArray(consumer)) {
      problems.push(`${at}.consumer must be an object`);
      return;
    }
    const cb = consumer.basic;
    if (cb !== undefined && (typeof cb !== "object" || cb === null || Array.isArray(cb))) {
      problems.push(`${at}.consumer.basic must be an object`);
    } else if (cb) {
      if (cb.enabled !== undefined && typeof cb.enabled !== "boolean") {
        problems.push(`${at}.consumer.basic.enabled must be a boolean`);
      }
      const port = cb.servicePort;
      if (port !== undefined && port !== null && port !== "") {
        if (!Number.isInteger(port) || port < 0 || port > 65535) {
          problems.push(`${at}.consumer.basic.servicePort must be an integer 0-65535`);
        } else if (port > 0 && ports.has(port)) {
          problems.push(`${at}.consumer.basic.servicePort ${port} clashes with "${ports.get(port)}"`);
        } else if (port > 0) {
          ports.set(port, id);
        }
      }
    }

    const delivery = consumer.delivery;
    if (delivery === undefined) return;
    if (typeof delivery !== "object" || delivery === null || Array.isArray(delivery)) {
      problems.push(`${at}.consumer.delivery must be an object`);
      return;
    }
    if (delivery.enabled !== undefined && typeof delivery.enabled !== "boolean") {
      problems.push(`${at}.consumer.delivery.enabled must be a boolean`);
    }
    if (delivery.groupAtOnly !== undefined && typeof delivery.groupAtOnly !== "boolean") {
      problems.push(`${at}.consumer.delivery.groupAtOnly must be a boolean`);
    }
    const conversations = delivery.conversations;
    if (conversations !== undefined && (typeof conversations !== "object" || conversations === null || Array.isArray(conversations))) {
      problems.push(`${at}.consumer.delivery.conversations must be an object`);
    } else if (conversations) {
      if (conversations.mode !== undefined && !["allow", "deny"].includes(conversations.mode)) {
        problems.push(`${at}.consumer.delivery.conversations.mode must be allow or deny`);
      }
      if (conversations.keys !== undefined && (!Array.isArray(conversations.keys) || conversations.keys.some((k) => typeof k !== "string"))) {
        problems.push(`${at}.consumer.delivery.conversations.keys must be an array of strings`);
      }
    }
    if (delivery.types !== undefined && (!Array.isArray(delivery.types) || delivery.types.some((t) => !["text", "attachment"].includes(t)))) {
      problems.push(`${at}.consumer.delivery.types must contain only text or attachment`);
    }
  });

  return problems;
}

export { ID_PATTERN, CREDENTIAL_FIELDS };
export default { validateConfig, ID_PATTERN, CREDENTIAL_FIELDS };
