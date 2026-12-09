"use strict";

// Local admin HTTP server: config API + static UI. Binds loopback only; no
// per-request credential — the loopback boundary is the trust boundary.
// The UI is plain HTML/JS/CSS served from ui/admin — no build step.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { readConfigFile, writeConfigFile, configFileOf } from "./config.js";
import { validateConfig } from "./validate.js";
import { instanceStatus, startInstance, stopInstance, REPO_ROOT } from "./processes.js";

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
      const problems = validateConfig(config, { types });
      if (problems.length) return send(res, 400, { ok: false, error: problems.join("; ") });
      writeConfigFile(configFile, config);
      log(`[admin] config saved (${config.channels.length} instances)`);
      return send(res, 200, { ok: true, config });
    }
    if (pathname === "/api/status" && method === "GET") {
      const config = readConfigFile(configFile);
      return send(res, 200, {
        instances: (config.channels || []).map((row) => instanceStatus(row.id, { dataDir })),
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
