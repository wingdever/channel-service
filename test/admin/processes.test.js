"use strict";

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { instanceStatus } from "@channel-service/admin/processes.js";
import { acquireChannelLock, releaseChannelLock } from "@channel-service/host/lock.js";

test("no lock file means not running", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "admin-proc-"));
  try {
    const st = instanceStatus("ghost", { dataDir: dir });
    assert.equal(st.running, false);
    assert.equal(st.pid, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("live holder pid means running; dead pid means not running", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "admin-proc-"));
  try {
    const channelsDir = path.join(dir, "channels");
    const live = acquireChannelLock("live", { dir: channelsDir });
    assert.equal(live.ok, true);
    let st = instanceStatus("live", { dataDir: dir });
    assert.equal(st.running, true);
    assert.equal(st.pid, process.pid);
    releaseChannelLock(live.file);

    const deadLock = path.join(channelsDir, "run-dead.lock");
    fs.writeFileSync(deadLock, JSON.stringify({ pid: 2147483647, at: new Date().toISOString() }));
    st = instanceStatus("dead", { dataDir: dir });
    assert.equal(st.running, false);
    assert.equal(st.pid, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
