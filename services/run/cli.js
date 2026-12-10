"use strict";

// Standalone channel service for one configured instance.
//
// It owns the platform connection, the message history (SQLite WAL), the
// instance lock and the HTTP/SSE surface core subscribes to. It does NOT
// import core: inbound messages are appended to history and published over
// SSE; a separate core process pulls them and runs the agent.
//
// This file is intentionally a thin CLI. The reusable service lifecycle lives
// in the host package so every driver shares it.
//
// Usage:
//   node services/run/cli.js --channel wing-bot
//   node services/run/cli.js --channel ami-yunhu --quiet
//   node services/run/cli.js --channel alice-qq --data-dir /var/lib/channel-service

import path from "node:path";
import process from "node:process";

import { loadConfig, createChannels, DEFAULT_CONFIG_FILE } from "@channel-service/host/registry.js";
import { startChannelService } from "@channel-service/host/runtime.js";
import { setDataRoot } from "@channel-service/host/paths.js";
import {
  normalizeInstances, readConfigFile, resolveServicePort, recordServicePort, recordPlatformInfo,
} from "@channel-service/admin/config.js";
import { createDirectFetch } from "@channel-service/platform-kit/net/direct-fetch.js";
import { drivers, types } from "./drivers.js";

function parseArgs(argv) {
  const out = { channel: null, config: null, dataDir: null, quiet: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--quiet") out.quiet = true;
    else if (arg === "--channel" || arg === "-c") out.channel = argv[++i];
    else if (arg.startsWith("--channel=")) out.channel = arg.slice("--channel=".length);
    else if (arg === "--config" || arg === "-C") out.config = argv[++i];
    else if (arg.startsWith("--config=")) out.config = arg.slice("--config=".length);
    else if (arg === "--data-dir" || arg === "-d") out.dataDir = argv[++i];
    else if (arg.startsWith("--data-dir=")) out.dataDir = arg.slice("--data-dir=".length);
    else if (arg === "--help" || arg === "-h") out.help = true;
    else throw new Error(`unknown argument "${arg}"`);
  }
  return out;
}

function stamp() {
  return new Date().toISOString().slice(11, 19);
}

function makeLogger(quiet) {
  return (...parts) => {
    if (quiet) return;
    console.log(`[${stamp()}]`, ...parts);
  };
}

const HELP = `usage: node services/run/cli.js --channel <instance-id> [options]

  --channel <id>   which instance from channels.json to start (default: first enabled)
  --config <file>  read another channels.json (tests / alternate deployments)
  --data-dir <dir> where history, locks and the service token live
                   (default: $CHANNEL_SERVICE_DATA_DIR or the repository root)
  --quiet          only print warnings/errors

  registered drivers: ${types.join(", ")}`;

function envKey(instanceId, field) {
  return `CHANNEL_${String(instanceId).toUpperCase().replace(/[^A-Z0-9]/g, "_")}_${field}`;
}

function instanceEnv(instanceId, field) {
  return process.env[envKey(instanceId, field)] || "";
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(HELP);
    return 0;
  }
  const log = makeLogger(args.quiet);
  if (args.dataDir) setDataRoot(args.dataDir);

  const configFile = args.config ? path.resolve(args.config) : DEFAULT_CONFIG_FILE();
  const instances = normalizeInstances(loadConfig(configFile)).filter((c) => c.enabled !== false);
  const id = args.channel || instances[0]?.id;
  if (!id) throw new Error(`no channel instance configured in ${args.config || "channels.json"}`);

  const instance = instances.find((c) => c.id === id);
  if (!instance) {
    throw new Error(`unknown channel "${id}" (configured: ${instances.map((c) => c.id).join(", ") || "none"})`);
  }
  const normalized = { ...instance, instanceId: instance.id };
  const expose = Boolean(instance.consumer) && instance.consumer.enabled !== false;

  // The cloud host sends plain fetch through a hijacking proxy that intermittently
  // answers the Feishu API with 504. The direct fetcher ignores proxy env for the
  // token and message calls; the websocket path is unaffected.
  const channels = await createChannels({
    drivers,
    config: { channels: [instance] },
    deps: {
      fetch: createDirectFetch(),
      log,
      onBotInfo: (info) => {
        if (recordPlatformInfo(configFile, id, info)) log(`[${id}] recorded platform identity`);
      },
    },
  });

  const requestedPort = resolveServicePort(normalized);
  const service = await startChannelService({
    instanceId: id,
    channels,
    port: requestedPort,
    expose,
    token: null,
    historyFile: instanceEnv(id, "HISTORY_DB") || process.env.CHANNEL_HISTORY_DB || null,
    archiveDir: instanceEnv(id, "ARCHIVE_DIR") || process.env.CHANNEL_ARCHIVE_DIR || null,
    delivery: instance.consumer && instance.consumer.delivery ? instance.consumer.delivery : null,
    log,
  });
  if (expose && requestedPort === 0 && recordServicePort(configFile, id, service.address.port)) {
    log(`[${id}] allocated servicePort ${service.address.port} -> ${configFile}`);
  }
  log(expose
    ? `[${id}] waiting for events; Ctrl-C to stop`
    : `[${id}] collecting to history without HTTP; Ctrl-C to stop`);

  // SIGUSR1 re-reads the config and applies only the exposure switch. Service
  // port and delivery changes still need a restart.
  process.on("SIGUSR1", () => {
    Promise.resolve().then(async () => {
      const current = normalizeInstances(readConfigFile(configFile)).find((row) => row.id === id);
      if (!current) return;
      const wanted = Boolean(current.consumer) && current.consumer.enabled !== false;
      const on = await service.setExposure(wanted);
      if (on && requestedPort === 0) recordServicePort(configFile, id, service.address.port);
      log(`[${id}] exposure ${on ? "enabled" : "disabled"}`);
    }).catch((err) => log(`[${id}] exposure switch failed: ${err.message}`));
  });

  let stopping = false;
  const shutdown = async (signal) => {
    if (stopping) return;
    stopping = true;
    log(`[${id}] ${signal}, closing`);
    await service.stop();
    process.exit(0);
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  await new Promise(() => {});
  return 0;
}

main().then(
  (code) => process.exit(code || 0),
  (err) => {
    console.error(err && err.message ? err.message : err);
    process.exit(1);
  }
);