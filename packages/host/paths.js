"use strict";

// Where this service keeps its state.
//
// The default is the repository root (two levels up from packages/host), so
// runtime config (channels.json) and data (data/channels/...) live beside the
// checkout and are kept out of git by .gitignore. Deployments that install the
// package elsewhere can override the root with CHANNEL_SERVICE_DATA_DIR or
// --data-dir — the default is a convenience, not a constraint.

import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_DATA_DIR = path.resolve(__dirname, "..", "..");

let override = null;

/** Point every default path at `dir`. Called once by the CLI after arg parsing. */
export function setDataRoot(dir) {
  override = dir ? path.resolve(dir) : null;
}

/** Absolute data root in effect right now. */
export function dataRoot() {
  return override || process.env.CHANNEL_SERVICE_DATA_DIR || DEFAULT_DATA_DIR;
}

/** Join parts under the data root. */
export function dataPath(...parts) {
  return path.join(dataRoot(), ...parts);
}

/** Convenience for the paths that were always `data/channels/<file>`. */
export function channelDataPath(file) {
  return dataPath("channels", file);
}

export default { DEFAULT_DATA_DIR, setDataRoot, dataRoot, dataPath, channelDataPath };
