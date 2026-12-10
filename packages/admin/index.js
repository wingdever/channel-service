"use strict";

import { createAdminServer } from "./server.js";
import { validateConfig, ID_PATTERN, CREDENTIAL_FIELDS } from "./validate.js";
import {
  readConfigFile,
  writeConfigFile,
  configFileOf,
  normalizeInstances,
  migrateConfig,
  recommendServicePort,
  resolveServicePort,
  recordServicePort,
  recordPlatformInfo,
  recordExposure,
} from "./config.js";
import { REPO_ROOT, instanceStatus, startInstance, stopInstance, signalInstance } from "./processes.js";

export {
  createAdminServer,
  validateConfig,
  ID_PATTERN,
  CREDENTIAL_FIELDS,
  readConfigFile,
  writeConfigFile,
  configFileOf,
  normalizeInstances,
  migrateConfig,
  recommendServicePort,
  resolveServicePort,
  recordServicePort,
  recordPlatformInfo,
  recordExposure,
  REPO_ROOT,
  instanceStatus,
  startInstance,
  stopInstance,
  signalInstance,
};

export default {
  createAdminServer,
  validateConfig,
  readConfigFile,
  writeConfigFile,
  instanceStatus,
  startInstance,
  stopInstance,
  signalInstance,
};
