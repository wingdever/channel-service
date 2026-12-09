"use strict";

// Read/write of channels.json for the admin API. Writes are atomic: a crash
// mid-write leaves either the old complete file or the new one, never a
// truncated JSON that would break every service on next start.

import fs from "node:fs";
import path from "node:path";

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

export default { readConfigFile, writeConfigFile, configFileOf };
