"use strict";

// Where this service keeps its state.
//
// Unlike core, a standalone channel service has no repository to live inside:
// it may be installed under /usr/lib, in a container, or in a checkout. So the
// data root is an explicit input (env or --data-dir), never inferred from the
// module's own __dirname. Inferring it was correct while this code lived in
// agent/lib/ and is wrong the moment it ships as its own package.

import os from "node:os";
import path from "node:path";

export const DEFAULT_DATA_DIR = path.join(os.homedir(), ".channel-service");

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