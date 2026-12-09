"use strict";

import { createAdminServer } from "./server.js";
import { validateConfig, ID_PATTERN, CREDENTIAL_FIELDS } from "./validate.js";
import { readConfigFile, writeConfigFile, configFileOf } from "./config.js";
import { REPO_ROOT, instanceStatus, startInstance, stopInstance } from "./processes.js";

export {
  createAdminServer,
  validateConfig,
  ID_PATTERN,
  CREDENTIAL_FIELDS,
  readConfigFile,
  writeConfigFile,
  configFileOf,
  REPO_ROOT,
  instanceStatus,
  startInstance,
  stopInstance,
};

export default {
  createAdminServer,
  validateConfig,
  readConfigFile,
  writeConfigFile,
  instanceStatus,
  startInstance,
  stopInstance,
};
