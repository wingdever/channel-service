"use strict";

// Local admin server for channel-service configuration.
//
// Usage:
//   node services/admin/cli.js
//   node services/admin/cli.js --admin-port 18770 --data-dir /var/lib/channel-service
//
// Serves ui/admin on loopback and exposes the config/process API under /api.
// Trust is the loopback boundary; there is no separate credential to paste.

import process from "node:process";
import path from "node:path";

import { createAdminServer } from "@channel-service/admin/server.js";
import { configFileOf } from "@channel-service/admin/config.js";
import { REPO_ROOT } from "@channel-service/admin/processes.js";
import { setDataRoot } from "@channel-service/host/paths.js";
import { types } from "../run/drivers.js";

function parseArgs(argv) {
  const out = { port: 18770, dataDir: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--admin-port" || arg === "-p") out.port = Number(argv[++i]);
    else if (arg.startsWith("--admin-port=")) out.port = Number(arg.slice("--admin-port=".length));
    else if (arg === "--data-dir" || arg === "-d") out.dataDir = argv[++i];
    else if (arg.startsWith("--data-dir=")) out.dataDir = arg.slice("--data-dir=".length);
    else if (arg === "--help" || arg === "-h") out.help = true;
    else throw new Error(`unknown argument "${arg}"`);
  }
  if (!Number.isInteger(out.port) || out.port < 1 || out.port > 65535) {
    throw new Error(`invalid --admin-port ${out.port}`);
  }
  return out;
}

const HELP = `usage: node services/admin/cli.js [options]

  --admin-port <port>  admin HTTP port (default 18770)
  --data-dir <dir>     service data root (default: repository root)

registered drivers: ${types.join(", ")}`;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log(HELP); return 0; }

  // Make admin and service instances agree on the data root.
  if (args.dataDir) setDataRoot(args.dataDir);
  const dataDir = args.dataDir || REPO_ROOT;
  const admin = createAdminServer({
    configFile: configFileOf(dataDir),
    types,
    dataDir,
    port: args.port,
    log: (line) => console.log(line),
  });
  const addr = await admin.listen();
  console.log(`[admin] channel-service config UI: ${addr.url}`);
  console.log(`[admin] config file: ${admin.configFile}`);
  console.log("[admin] Ctrl-C to stop");

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    await admin.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  // Keep the process alive; the server listens in the background.
  await new Promise(() => {});
}

main().then(
  (code) => process.exit(code || 0),
  (err) => {
    console.error(err && err.message ? err.message : err);
    process.exit(1);
  }
);
