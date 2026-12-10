"use strict";

// Config plumbing for channel instances.
//
// Discovery used to live here too, scanning a drivers directory. That is gone
// on purpose: a standalone service declares its drivers as a literal list, so
// starting one platform cannot load another platform's SDK by accident.
//
// Credentials may be injected from env (`<PREFIX>_<ID>_<FIELD>`), which wins
// over the file: keeps container/CI runs free of secrets on disk.

import fs from "fs";

/**
 * Read an instances config file, applying env overrides to credentials.
 * @param {string} file
 * @param {{key?: string, envPrefix?: string}} [options]
 */
export function readConfig(file, { key = "channels", envPrefix = "CHANNEL" } = {}) {
  let raw = { [key]: [] };
  if (fs.existsSync(file)) raw = JSON.parse(fs.readFileSync(file, "utf8"));
  const instances = (raw[key] || []).map((instance) => applyEnvOverrides(instance, envPrefix));
  return { ...raw, [key]: instances };
}

/**
 * The environment variable that can supply one credential field. Exported so a
 * driver's "credential missing" error can name the exact variable a user should
 * set, instead of leaving them to guess the naming convention.
 *
 * @param {string} instanceId
 * @param {string} field
 * @param {string} [envPrefix]
 */
export function envNameFor(instanceId, field, envPrefix = "CHANNEL") {
  const envBase = envPrefix + "_" + String(instanceId).toUpperCase().replace(/[^A-Z0-9]/g, "_") + "_";
  return envBase + String(field).replace(/[^A-Za-z0-9]/g, "_").toUpperCase();
}

/**
 * Credentials may come from env (`<PREFIX>_<ID>_<FIELD>`), which wins over the
 * file. Keeps container/CI runs free of secrets on disk.
 */
export function applyEnvOverrides(instance, envPrefix = "CHANNEL") {
  if (!instance || !instance.id) return instance;
  const platform = instance.platform && typeof instance.platform === "object" ? instance.platform : null;
  const source = platform ? platform.credentials : instance.credentials;
  if (!source || typeof source !== "object" || Array.isArray(source)) return instance;
  const credentials = { ...source };
  for (const field of Object.keys(credentials)) {
    const envName = envNameFor(instance.id, field, envPrefix);
    if (process.env[envName]) credentials[field] = process.env[envName];
  }
  if (platform) return { ...instance, platform: { ...platform, credentials } };
  return { ...instance, credentials };
}
