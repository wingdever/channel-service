"use strict";

// Slot loader for channels (bot accounts).
//
// This used to scan `PROJECT_ROOT/channels` for directories and import every
// driver it found, which meant starting one bot loaded the SDK of another. Now
// the caller passes an explicit driver table, so the set of loaded platforms is
// a visible line of code in services/run/drivers.js rather than a side effect
// of the filesystem.

import fs from "node:fs";

import { assertChannel } from "@channel-service/contract/contract.js";
import { readConfig } from "@channel-service/platform-kit/registry-kit.js";
import { dataPath } from "./paths.js";

export const DEFAULT_CONFIG_FILE = () => process.env.CHANNEL_SERVICE_CONFIG || dataPath("channels.json");

export function loadConfig(file = DEFAULT_CONFIG_FILE()) {
  if (!fs.existsSync(file)) {
    throw new Error(
      `channel config not found: ${file}\n` +
        `create it, or set CHANNEL_SERVICE_CONFIG / --config to point at one.`
    );
  }
  return readConfig(file, { key: "channels", envPrefix: "CHANNEL" });
}

/**
 * Build every enabled instance and validate it against the contract.
 *
 * @param {Object} options
 * @param {{type: string, createChannel: Function}[]} options.drivers
 * @param {Object} [options.config]
 * @param {Object} [options.deps]
 * @param {string} [options.only] build a single instance id
 * @returns {Promise<Object[]>}
 */
export async function createChannels({ drivers = [], config = loadConfig(), deps = {}, only = null } = {}) {
  const table = new Map();
  for (const driver of drivers) {
    if (!driver || typeof driver.createChannel !== "function") {
      throw new TypeError(`driver ${driver && driver.type ? driver.type : "?"} has no createChannel`);
    }
    if (!driver.type) throw new TypeError("driver is missing its type");
    if (table.has(driver.type)) throw new TypeError(`duplicate driver type "${driver.type}"`);
    table.set(driver.type, driver.createChannel);
  }
  if (!table.size) throw new Error("createChannels needs at least one driver");

  const instances = (config.channels || []).filter((c) => c && c.enabled !== false);
  const built = [];
  for (const instance of instances) {
    const id = instance.id || instance.type;
    if (only && id !== only) continue;
    const factory = table.get(instance.type);
    if (!factory) {
      throw new Error(
        `unknown channel type "${instance.type}" for instance "${id}" (registered: ${[...table.keys()].join(", ")})`
      );
    }
    const channel = factory({ instance: { ...instance, id }, deps: await resolveDeps(driver(drivers, instance.type), instance, deps) });
    assertChannel(channel);
    built.push(channel);
  }
  if (!built.length) {
    throw new Error(only ? `channel "${only}" is not configured or not enabled` : "no enabled channel instances in config");
  }
  return built;
}

function driver(drivers, type) {
  return drivers.find((d) => d.type === type) || null;
}

/**
 * A driver may need process-level wiring it cannot build from instance config
 * alone (feishu's SDK connection, for instance). `depsFor` lets it contribute
 * without this loader knowing any platform names. It is awaited so a driver can
 * lazy-load a heavy SDK only when that platform actually starts.
 */
async function resolveDeps(driverModule, instance, baseDeps) {
  if (!driverModule || typeof driverModule.depsFor !== "function") return baseDeps;
  const extra = await driverModule.depsFor({ instance, deps: baseDeps });
  return { ...baseDeps, ...(extra || {}) };
}

export default { loadConfig, createChannels, DEFAULT_CONFIG_FILE };