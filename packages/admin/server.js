"use strict";

// Local admin HTTP server: config API + static UI. Binds loopback only; no
// per-request credential — the loopback boundary is the trust boundary.
// The UI is plain HTML/JS/CSS served from ui/admin — no build step.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import {
  readConfigFile, writeConfigFile, configFileOf, recommendServicePort, recordExposure,
} from "./config.js";
import { validateConfig } from "./validate.js";
import { instanceStatus, startInstance, stopInstance, signalInstance, REPO_ROOT } from "./processes.js";

const UI_DIR = path.join(REPO_ROOT, "ui", "admin");
const MAX_BODY = 1024 * 1024;

function send(res, status, value, type = "application/json") {
  res.writeHead(status, { "Content-Type": type });
  res.end(typeof value === "string" || value == null ? value : JSON.stringify(value));
}

function readBody(req) {
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (Buffer.byteLength(body) > MAX_BODY) resolve(null);
    });
    req.on("end", () => resolve(body));
    req.on("error", () => resolve(null));
  });
}

/**
 * Keep platform-reported identity and a runtime-written servicePort when the
 * form omits them. An explicit value in the incoming config always wins.
 */
export function preserveRuntimeFields(incoming, current) {
  const rows = Array.isArray(incoming && incoming.channels) ? incoming.channels : [];
  const currentRows = Array.isArray(current && current.channels) ? current.channels : [];
  const byId = new Map(currentRows.filter((row) => row && row.id).map((row) => [row.id, row]));
  return {
    ...incoming,
    channels: rows.map((row) => {
      const old = row && row.id ? byId.get(row.id) : null;
      if (!old) return row;
      let next = row;
      const oldPlatform = old.platform || {};
      const oldOptions = oldPlatform.options || {};
      const nextPlatform = { ...(row.platform || {}) };
      const nextOptions = { ...(nextPlatform.options || {}) };
      let optionsChanged = false;
      for (const key of ["botId", "nickname"]) {
        if (nextOptions[key] === undefined && oldOptions[key] !== undefined) {
          nextOptions[key] = oldOptions[key];
          optionsChanged = true;
        }
      }
      if (optionsChanged) next = { ...next, platform: { ...nextPlatform, options: nextOptions } };
      const oldBasic = (old.consumer && old.consumer.basic) || {};
      const nextConsumer = next.consumer;
      if (nextConsumer && nextConsumer.basic && Number.isInteger(oldBasic.servicePort)
        && (nextConsumer.basic.servicePort === undefined || nextConsumer.basic.servicePort === null || nextConsumer.basic.servicePort === "")) {
        next = {
          ...next,
          consumer: { ...nextConsumer, basic: { ...nextConsumer.basic, servicePort: oldBasic.servicePort } },
        };
      }
      return next;
    }),
  };
}

function staticFile(res, pathname) {
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const file = path.join(UI_DIR, rel);
  // Never serve outside ui/admin.
  if (!file.startsWith(UI_DIR + path.sep) && file !== path.join(UI_DIR, "index.html")) {
    return send(res, 403, "forbidden", "text/plain");
  }
  let data;
  try { data = fs.readFileSync(file); } catch (_) { return send(res, 404, "not found", "text/plain"); }
  const ext = path.extname(file);
  const type = ext === ".html" ? "text/html; charset=utf-8"
    : ext === ".css" ? "text/css; charset=utf-8"
    : ext === ".js" ? "text/javascript; charset=utf-8"
    : "application/octet-stream";
  res.writeHead(200, { "Content-Type": type });
  res.end(data);
}

export function createAdminServer({
  configFile = configFileOf(process.env.CHANNEL_SERVICE_DATA_DIR || REPO_ROOT),
  types = [],
  dataDir = null,
  host = "127.0.0.1",
  port = 0,
  log = () => {},
} = {}) {
  let server = null;
  let boundPort = port;

  async function handleApi(req, res, pathname) {
    const method = req.method;
    if (pathname === "/api/config" && method === "GET") {
      return send(res, 200, { config: readConfigFile(configFile), types });
    }
    if (pathname === "/api/config" && method === "PUT") {
      const body = await readBody(req);
      if (body == null) return send(res, 413, { ok: false, error: "body too large" });
      let config;
      try { config = JSON.parse(body); } catch (_) { return send(res, 400, { ok: false, error: "bad json" }); }
      const merged = preserveRuntimeFields(config, readConfigFile(configFile));
      const problems = validateConfig(merged, { types });
      if (problems.length) return send(res, 400, { ok: false, error: problems.join("; ") });
      writeConfigFile(configFile, merged);
      log(`[admin] config saved (${merged.channels.length} instances)`);
      return send(res, 200, { ok: true, config: merged });
    }
    if (pathname === "/api/recommend-port" && method === "GET") {
      const port = await recommendServicePort(readConfigFile(configFile));
      return send(res, 200, { port });
    }
    if (pathname === "/api/status" && method === "GET") {
      const config = readConfigFile(configFile);
      return send(res, 200, {
        instances: (config.channels || []).map((row) => instanceStatus(row.id, { dataDir })),
      });
    }
    const exposure = pathname.match(/^\/api\/instances\/([^/]+)\/exposure$/);
    if (exposure && method === "POST") {
      const id = decodeURIComponent(exposure[1]);
      const body = await readBody(req);
      if (body == null) return send(res, 413, { ok: false, error: "body too large" });
      let payload;
      try { payload = JSON.parse(body); } catch (_) { return send(res, 400, { ok: false, error: "bad json" }); }
      if (!payload || typeof payload.enabled !== "boolean") {
        return send(res, 400, { ok: false, error: "enabled must be a boolean" });
      }
      const config = readConfigFile(configFile);
      const row = (config.channels || []).find((item) => item && item.id === id);
      if (!row) return send(res, 404, { ok: false, error: `unknown instance "${id}"` });
      const hasPort = row.consumer && row.consumer.basic && row.consumer.basic.servicePort;
      const port = payload.enabled && !hasPort ? await recommendServicePort(config) : undefined;
      const consumer = recordExposure(configFile, id, payload.enabled, port);
      const status = instanceStatus(id, { dataDir });
      if (status.running) signalInstance(id, { log });
      log(`[admin] exposure for ${id} -> ${payload.enabled}`);
      return send(res, 200, {
        ok: true,
        enabled: payload.enabled,
        running: status.running,
        servicePort: consumer.basic.servicePort,
      });
    }
    const action = pathname.match(/^\/api\/instances\/([^/]+)\/(start|stop)$/);
    if (action && method === "POST") {
      const id = decodeURIComponent(action[1]);
      const config = readConfigFile(configFile);
      if (!(config.channels || []).some((row) => row.id === id)) {
        return send(res, 404, { ok: false, error: `unknown instance "${id}"` });
      }
      const result = action[2] === "start"
        ? startInstance(id, { dataDir, log })
        : stopInstance(id, { log });
      return send(res, result.ok ? 200 : 409, result);
    }
    return send(res, 404, { ok: false, error: "not found" });
  }

  function listen() {
    if (server) return Promise.resolve(address());
    server = http.createServer((req, res) => {
      const pathname = (req.url || "").split("?")[0];
      const isApi = pathname.startsWith("/api/");
      if (isApi) {
        handleApi(req, res, pathname).catch((err) => send(res, 500, { ok: false, error: err.message }));
        return;
      }
      if (req.method !== "GET") return send(res, 405, "method not allowed", "text/plain");
      staticFile(res, pathname);
    });
    return new Promise((resolve, reject) => {
      server.on("error", reject);
      server.listen(boundPort, host, () => {
        boundPort = server.address().port;
        resolve(address());
      });
    });
  }

  function address() {
    return { host, port: boundPort, url: `http://${host}:${boundPort}` };
  }

  function close() {
    return new Promise((resolve) => {
      if (!server) return resolve();
      const current = server;
      server = null;
      current.close(resolve);
    });
  }

  return { listen, close, address, configFile, types };
}

export default { createAdminServer };
