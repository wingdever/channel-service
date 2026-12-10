"use strict";

// Read/write of channels.json for the admin API and the run CLI.
// Writes are atomic: a crash mid-write leaves either the old complete file or
// the new one, never a truncated JSON that would break every service on next
// start. Each row has platform.basic/credentials/options and consumer.basic/delivery.

import fs from "node:fs";
import net from "node:net";
import path from "node:path";

export const RECOMMEND_PORT_START = 18766;
export const RECOMMEND_PORT_END = 18799;
const PLATFORM_OPTION_KEYS = ["botId", "nickname", "qps", "intents", "throttleMs", "mode"];

export function readConfigFile(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : { channels: [] };
  } catch (_) {
    return { channels: [] };
  }
}

export function writeConfigFile(file, config) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  // Credentials live here: restrict to owner before writing any content.
  fs.writeFileSync(temp, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(temp, file);
  return config;
}

export function configFileOf(dataRoot) {
  return path.join(dataRoot, "channels.json");
}

/** Convert a stored row to the flat shape drivers/host consume. */
export function normalizeInstances(config) {
  const rows = Array.isArray(config && config.channels) ? config.channels : [];
  return rows.map((row) => {
    const platform = (row && row.platform) || {};
    const basic = platform.basic || {};
    const options = platform.options || {};
    const consumer = (row && row.consumer) || null;
    const basicConsumer = consumer && consumer.basic ? consumer.basic : consumer || {};
    return {
      ...row,
      type: basic.type !== undefined ? basic.type : platform.type,
      enabled: basic.enabled !== false && platform.enabled !== false,
      credentials: { ...(platform.credentials || {}) },
      botId: String(options.botId || platform.botId || ""),
      nickname: String(options.nickname || platform.nickname || ""),
      options: { ...options },
      consumer: consumer ? {
        enabled: basicConsumer.enabled !== false,
        servicePort: basicConsumer.servicePort,
        delivery: consumer.delivery || null,
      } : null,
    };
  });
}

/** Bring any earlier layout into platform/consumer nesting. */
export function migrateConfig(config) {
  const rows = Array.isArray(config && config.channels) ? config.channels : [];
  return {
    ...config,
    channels: rows.map((row) => {
      if (row && row.platform && row.platform.basic) return row;
      const source = row || {};
      const credentials = { ...(source.credentials || {}) };
      const oldPlatform = source.platform || {};
      const platform = {
        basic: {
          type: oldPlatform.type || source.type,
          enabled: oldPlatform.enabled !== false && source.enabled !== false,
        },
        credentials: { ...(oldPlatform.credentials || credentials) },
        options: {},
      };
      if (platform.basic.type === "yunhu") {
        platform.credentials = {
          botId: platform.credentials.botId || "",
          token: platform.credentials.token || "",
        };
      } else {
        delete platform.credentials.botId;
      }
      for (const key of PLATFORM_OPTION_KEYS) {
        const value = oldPlatform[key] !== undefined ? oldPlatform[key] : (source.options || {})[key];
        if (value !== undefined) platform.options[key] = value;
      }
      if (!platform.options.botId && credentials.botId) platform.options.botId = credentials.botId;

      const oldConsumer = oldPlatform.consumer || source.consumer || {};
      const sourceOptions = source.options || {};
      const basic = {
        enabled: oldConsumer.enabled !== false,
        servicePort: oldConsumer.servicePort !== undefined ? oldConsumer.servicePort : sourceOptions.servicePort,
      };
      const next = { id: source.id, platform };
      if (source.consumer || sourceOptions.servicePort !== undefined) {
        next.consumer = { basic, delivery: oldConsumer.delivery || sourceOptions.delivery };
      }
      return next;
    }),
  };
}

/** First bindable port in the recommended range that no instance has claimed. */
export async function recommendServicePort(config) {
  const used = new Set();
  const rows = Array.isArray(config && config.channels) ? config.channels : [];
  for (const row of rows) {
    const consumer = row && row.consumer;
    const port = consumer && consumer.basic ? consumer.basic.servicePort : consumer && consumer.servicePort;
    if (Number.isInteger(port)) used.add(port);
  }
  for (let port = RECOMMEND_PORT_START; port <= RECOMMEND_PORT_END; port += 1) {
    if (used.has(port)) continue;
    const free = await new Promise((resolve) => {
      const server = net.createServer();
      server.once("error", () => resolve(false));
      server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
    });
    if (free) return port;
  }
  throw new Error(`no free servicePort in ${RECOMMEND_PORT_START}-${RECOMMEND_PORT_END}`);
}

/**
 * servicePort resolution: instance env > global env > consumer config > 0.
 * Zero means "let the OS pick a free port"; the run CLI writes the chosen
 * port back to consumer.basic.servicePort.
 */
export function resolveServicePort(instance, env = process.env) {
  const id = instance.instanceId || instance.id;
  const key = `CHANNEL_${String(id).toUpperCase().replace(/[^A-Z0-9]/g, "_")}_SERVICE_PORT`;
  const configured = env[key]
    || env.CHANNEL_SERVICE_PORT
    || (instance.consumer && instance.consumer.servicePort)
    || (instance.options && instance.options.servicePort)
    || 0;
  const port = Number(configured);
  if (!Number.isInteger(port) || port < 0) {
    throw new Error(`invalid service port for channel "${id}": ${configured}`);
  }
  return port;
}

/** Persist a port allocated at startup into consumer.basic.servicePort. */
export function recordServicePort(file, instanceId, port) {
  if (!Number.isInteger(port) || port <= 0) return false;
  const config = readConfigFile(file);
  const rows = Array.isArray(config.channels) ? config.channels : [];
  const index = rows.findIndex((row) => row && row.id === instanceId);
  if (index < 0 || !rows[index].consumer || !rows[index].consumer.basic) return false;
  const basic = rows[index].consumer.basic;
  if (basic.servicePort !== undefined && basic.servicePort !== null && basic.servicePort !== "" && Number(basic.servicePort) > 0) return false;
  const channels = rows.map((row, i) => i === index
    ? { ...row, consumer: { ...row.consumer, basic: { ...row.consumer.basic, servicePort: port } } }
    : row);
  writeConfigFile(file, { ...config, channels });
  return true;
}

/** Persist platform-reported bot identity into platform.options. */
export function recordPlatformInfo(file, instanceId, { botId, nickname } = {}) {
  const config = readConfigFile(file);
  const rows = Array.isArray(config.channels) ? config.channels : [];
  const index = rows.findIndex((row) => row && row.id === instanceId);
  if (index < 0) return false;
  const platform = rows[index].platform || {};
  const options = { ...(platform.options || {}) };
  const changedBot = Boolean(botId) && String(options.botId || "") !== String(botId);
  const changedNick = Boolean(nickname) && String(options.nickname || "") !== String(nickname);
  if (!changedBot && !changedNick) return false;
  if (changedBot) options.botId = String(botId);
  if (changedNick) options.nickname = String(nickname);
  const channels = rows.map((row, i) => i === index
    ? { ...row, platform: { ...platform, options } }
    : row);
  writeConfigFile(file, { ...config, channels });
  return true;
}

/** Write the exposure switch; returns the stored state for the caller to signal. */
export function recordExposure(file, instanceId, enabled, servicePort) {
  const config = readConfigFile(file);
  const rows = Array.isArray(config.channels) ? config.channels : [];
  const index = rows.findIndex((row) => row && row.id === instanceId);
  if (index < 0) return null;
  const row = rows[index];
  const basic = { ...((row.consumer && row.consumer.basic) || {}) };
  if (servicePort !== undefined && !basic.servicePort) basic.servicePort = servicePort;
  basic.enabled = Boolean(enabled);
  const consumer = { ...(row.consumer || {}), basic };
  const channels = rows.map((r, i) => (i === index ? { ...r, consumer } : r));
  writeConfigFile(file, { ...config, channels });
  return consumer;
}

export default {
  readConfigFile,
  writeConfigFile,
  configFileOf,
  normalizeInstances,
  migrateConfig,
  recommendServicePort,
  resolveServicePort,
  recordServicePort,
  recordPlatformInfo,
  recordExposure,
};
