"use strict";

// Instance process control for the admin API. The service already owns a
// per-instance lock file (channels/run-<id>.lock) holding the holder pid, so
// status comes from that rather than a second source of truth: a pid that is
// still alive means the instance is running.

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { channelLockFile, isPidAlive } from "@channel-service/host/lock.js";
import { channelDataPath } from "@channel-service/host/paths.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "..", "..");
const CLI = path.join(REPO_ROOT, "services", "run", "cli.js");

function lockFor(id, dataRoot = null) {
  // dataRoot is the service data root; instance locks live in <root>/channels/.
  // Without an explicit root, use the host's current data/channels path (set
  // once by setDataRoot from --data-dir / CHANNEL_SERVICE_DATA_DIR).
  const dir = dataRoot ? path.join(dataRoot, "channels") : channelDataPath("");
  return channelLockFile(id, { dir });
}

export function instanceStatus(id, { dataDir = null } = {}) {
  const file = lockFor(id, dataDir);
  let holder = null;
  try { holder = JSON.parse(fs.readFileSync(file, "utf8")); } catch (_) { /* no lock */ }
  const pid = holder && Number(holder.pid);
  const running = Boolean(pid && isPidAlive(pid));
  return {
    instanceId: String(id),
    running,
    pid: running ? pid : null,
    lockFile: file,
    startedAt: running && holder.at ? holder.at : null,
  };
}

export function startInstance(id, { dataDir = null, env = process.env, log = () => {} } = {}) {
  const status = instanceStatus(id);
  if (status.running) {
    return { ok: false, error: `instance "${id}" is already running (pid ${status.pid})` };
  }
  const args = [CLI, "--channel", String(id)];
  if (dataDir) args.push("--data-dir", dataDir);
  const child = spawn(process.execPath, args, {
    cwd: REPO_ROOT,
    detached: true,
    stdio: "ignore",
    env: { ...env },
  });
  child.on("error", (err) => log(`[admin] spawn ${id} failed: ${err.message}`));
  child.unref();
  return { ok: true, pid: child.pid, message: `instance "${id}" starting (pid ${child.pid})` };
}

export function signalInstance(id, { signal = "SIGUSR1", log = () => {} } = {}) {
  const status = instanceStatus(id);
  if (!status.running) return { ok: false, error: `instance "${id}" is not running` };
  try {
    process.kill(status.pid, signal);
    log(`[admin] sent ${signal} to ${id} (pid ${status.pid})`);
    return { ok: true, pid: status.pid };
  } catch (err) {
    return { ok: false, error: `cannot signal ${id}: ${err.message}` };
  }
}

export function stopInstance(id, { signal = "SIGTERM", log = () => {} } = {}) {
  const status = instanceStatus(id);
  if (!status.running) {
    return { ok: false, error: `instance "${id}" is not running` };
  }
  try {
    process.kill(status.pid, signal);
    log(`[admin] sent ${signal} to ${id} (pid ${status.pid})`);
    return { ok: true, pid: status.pid, message: `stop signal sent to "${id}"` };
  } catch (err) {
    return { ok: false, error: `cannot stop ${id}: ${err.message}` };
  }
}

export default { REPO_ROOT, instanceStatus, startInstance, stopInstance, signalInstance };
