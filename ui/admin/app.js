"use strict";

// Admin UI: plain JS, no build step. Talks to the admin server's /api over
// loopback; no credential is needed in the page.

const CRED_FIELDS = {
  qq: ["appId", "appSecret"],
  feishu: ["appId", "appSecret"],
  yunhu: ["botId", "token"],
};
const PRIMARY_FIELD = { qq: "appId", feishu: "appId", yunhu: "botId" };

const $ = (id) => document.getElementById(id);
const state = { config: null, status: [], types: [] };

async function api(path, options = {}) {
  const headers = Object.assign({}, options.headers || {});
  if (options.body) headers["Content-Type"] = "application/json";
  const res = await fetch(path, Object.assign({}, options, { headers }));
  let body = null;
  try { body = await res.json(); } catch (_) { /* non-json */ }
  if (!res.ok) {
    const err = new Error((body && body.error) || `http ${res.status}`);
    if (res.status === 401) err.code = 401;
    throw err;
  }
  return body;
}

function notice(message, kind = "info") {
  const el = $("notice");
  el.textContent = message;
  el.className = `notice notice-${kind}`;
  el.hidden = !message;
}

function statusOf(id) {
  return state.status.find((row) => row.instanceId === id);
}

function exposureOf(row) {
  const basic = (row.consumer && row.consumer.basic) || {};
  return { enabled: basic.enabled !== false, servicePort: basic.servicePort || null };
}

function renderList() {
  const list = $("list");
  list.textContent = "";
  const channels = (state.config && state.config.channels) || [];
  if (!channels.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "还没有实例。点「新增实例」开始配置。";
    list.appendChild(empty);
    return;
  }
  channels.forEach((row) => {
    const st = statusOf(row.id);
    const item = document.createElement("div");
    item.className = "row";

    const name = document.createElement("span");
    name.className = "row-name";
    name.textContent = row.id;
    item.appendChild(name);

    const platform = ((row.platform || {}).basic) || {};
    const exposure = exposureOf(row);
    const meta = document.createElement("span");
    meta.className = "row-meta";
    meta.textContent = `${platform.type || "?"} · ${platform.enabled === false ? "停用" : "启用"} · ${exposure.enabled ? `暴露 :${exposure.servicePort || "—"}` : "仅入库"}`;
    item.appendChild(meta);

    const running = st && st.running;
    const badge = document.createElement("span");
    badge.className = `badge ${running ? "badge-on" : "badge-off"}`;
    badge.textContent = running ? `运行中 pid ${st.pid}` : "未运行";
    item.appendChild(badge);

    const actions = document.createElement("span");
    actions.className = "row-actions";
    const toggle = document.createElement("button");
    toggle.className = "btn btn-sm";
    toggle.type = "button";
    toggle.textContent = running ? "停止" : "启动";
    toggle.addEventListener("click", () => act(row.id, running ? "stop" : "start"));
    actions.appendChild(toggle);

    if (running) {
      const stateLabel = document.createElement("span");
      stateLabel.className = `btn btn-sm ${exposure.enabled ? "exposure-on" : "exposure-off"}`;
      stateLabel.textContent = exposure.enabled ? `已暴露 :${exposure.servicePort || "—"}` : "仅入库";
      actions.appendChild(stateLabel);

      const switchBtn = document.createElement("button");
      switchBtn.className = "btn btn-sm";
      switchBtn.type = "button";
      switchBtn.textContent = exposure.enabled ? "关闭暴露" : "开启暴露";
      switchBtn.addEventListener("click", () => toggleExposure(row.id, !exposure.enabled));
      actions.appendChild(switchBtn);
    }

    const edit = document.createElement("button");
    edit.className = "btn btn-sm";
    edit.type = "button";
    edit.textContent = "编辑";
    edit.addEventListener("click", () => openEditor(row));
    actions.appendChild(edit);
    item.appendChild(actions);
    list.appendChild(item);
  });
}

async function toggleExposure(id, enabled) {
  try {
    const result = await api(`/api/instances/${encodeURIComponent(id)}/exposure`, {
      method: "POST",
      body: JSON.stringify({ enabled }),
    });
    if (!result.ok) { notice(result.error || "操作失败", "error"); return; }
    notice(result.running
      ? `${id} 已${enabled ? "开放" : "关闭"} HTTP 服务`
      : `${id} 配置已更新，启动实例后生效`, "ok");
    await load();
  } catch (err) {
    notice(err.message, "error");
  }
}

// A spawned process writes its lock file asynchronously, so a single status
// read right after start/stop is stale. Poll until the state settles.
async function waitForStatus(id, wantRunning, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await refreshStatus();
    const st = statusOf(id);
    if (Boolean(st && st.running) === wantRunning) return true;
    renderList();
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return false;
}

async function act(id, action) {
  const isStart = action === "start";
  notice(`正在${isStart ? "启动" : "停止"} ${id}…`);
  try {
    const result = await api(`/api/instances/${encodeURIComponent(id)}/${action}`, { method: "POST" });
    if (!result.ok) {
      notice(result.error || "操作失败", "error");
      return;
    }
    const settled = await waitForStatus(id, isStart);
    renderList();
    notice(settled
      ? (isStart ? `${id} 已运行` : `${id} 已停止`)
      : `${id} 状态未确认，请点刷新查看`, settled ? "ok" : "error");
  } catch (err) {
    notice(err.message, "error");
  }
}

function fillSelect(select) {
  select.textContent = "";
  const types = state.types.length ? state.types : Object.keys(CRED_FIELDS);
  types.forEach((type) => {
    const option = document.createElement("option");
    option.value = type;
    option.textContent = type;
    select.appendChild(option);
  });
}

function renderCredFields(wrap, type, credentials, prefix) {
  wrap.textContent = "";
  (CRED_FIELDS[type] || []).forEach((field) => {
    const label = document.createElement("label");
    label.textContent = field;
    const input = document.createElement("input");
    input.name = `${prefix}${field}`;
    input.autocomplete = "off";
    input.value = credentials[field] == null ? "" : String(credentials[field]);
    label.appendChild(input);
    wrap.appendChild(label);
  });
}

let editingId = null;

async function openEditor(row) {
  editingId = row ? row.id : null;
  const token = Symbol("editor");
  openEditor.token = token;
  $("editorTitle").textContent = row ? `编辑实例 ${row.id}` : "新增实例";
  $("deleteBtn").hidden = !row;
  const form = $("editorForm");
  const platform = (row && row.platform) || {};
  const basic = platform.basic || {};
  const options = platform.options || {};
  const consumer = (row && row.consumer) || {};
  const cb = consumer.basic || {};

  fillSelect($("typeSelect"));
  form.type.value = basic.type || (state.types[0] || "qq");
  form.platformEnabled.checked = basic.enabled !== false;
  form.platformBotId.value = options.botId || "";
  form.platformNickname.value = options.nickname || "";
  form.qps.value = options.qps == null ? "" : options.qps;
  form.throttleMs.value = options.throttleMs == null ? "" : options.throttleMs;
  form.mode.value = options.mode || "";
  form.intents.value = options.intents == null ? "" : options.intents;
  renderCredFields($("credFields"), form.type.value, platform.credentials || {}, "cred-");

  form.consumerEnabled.checked = row ? cb.enabled !== false : true;
  form.servicePort.value = cb.servicePort == null ? "" : cb.servicePort;
  if (!row) {
    try {
      const result = await api("/api/recommend-port");
      if (openEditor.token === token) form.servicePort.value = result.port;
    } catch (_) { /* the user can type a port */ }
  }

  const delivery = consumer.delivery || {};
  form.deliveryEnabled.checked = delivery.enabled !== false;
  form.conversationMode.value = (delivery.conversations && delivery.conversations.mode) || "";
  form.conversationKeys.value = ((delivery.conversations && delivery.conversations.keys) || []).join(", ");
  form.groupAtOnly.checked = delivery.groupAtOnly !== false;
  const types = Array.isArray(delivery.types) ? delivery.types : ["text"];
  form.typeText.checked = types.includes("text");
  form.typeAttachment.checked = types.includes("attachment");

  $("formError").hidden = true;
  $("editor").hidden = false;
}

function closeEditor() {
  $("editor").hidden = true;
  editingId = null;
}

function collectForm() {
  const form = $("editorForm");
  const type = form.type.value;
  const credentials = {};
  (CRED_FIELDS[type] || []).forEach((field) => {
    const value = form.elements[`cred-${field}`];
    if (value && value.value !== "") credentials[field] = value.value;
  });

  const platform = {
    basic: { type, enabled: form.platformEnabled.checked },
    credentials,
    options: {},
  };
  if (form.platformBotId.value) platform.options.botId = form.platformBotId.value.trim();
  if (form.platformNickname.value) platform.options.nickname = form.platformNickname.value.trim();
  [["qps", Number], ["throttleMs", Number], ["intents", Number]].forEach(([key, cast]) => {
    const el = form.elements[key];
    if (el && el.value !== "") platform.options[key] = cast(el.value);
  });
  const mode = form.elements.mode.value.trim();
  if (mode) platform.options.mode = mode;

  const delivery = {
    enabled: form.deliveryEnabled.checked,
    groupAtOnly: form.groupAtOnly.checked,
    types: [],
  };
  if (form.typeText.checked) delivery.types.push("text");
  if (form.typeAttachment.checked) delivery.types.push("attachment");
  const keys = form.conversationKeys.value.split(",").map((s) => s.trim()).filter(Boolean);
  const conversationMode = form.conversationMode.value;
  if (conversationMode && keys.length) delivery.conversations = { mode: conversationMode, keys };

  const consumer = { basic: { enabled: form.consumerEnabled.checked }, delivery };
  if (form.servicePort.value !== "") consumer.basic.servicePort = Number(form.servicePort.value);

  let id = editingId;
  if (!id) {
    const primary = credentials[PRIMARY_FIELD[type]] || "";
    if (!primary) throw new Error(`请填写 ${PRIMARY_FIELD[type] || "主凭据"} 以生成实例 id`);
    id = `${type}-${primary}`;
  }
  return { id, platform, consumer };
}

async function saveConfig(config) {
  const result = await api("/api/config", { method: "PUT", body: JSON.stringify(config) });
  state.config = result.config;
  return result;
}

$("editorForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  let row;
  try { row = collectForm(); } catch (err) { showFormError(err.message); return; }
  const channels = (state.config && state.config.channels) || [];
  const index = channels.findIndex((item) => item.id === (editingId || row.id));
  if (editingId && index < 0) { showFormError("原实例已不存在"); return; }
  if (!editingId && channels.some((item) => item.id === row.id)) { showFormError("实例 id 已存在"); return; }
  if (index >= 0) channels[index] = row; else channels.push(row);
  try {
    await saveConfig({ channels });
    closeEditor();
    notice("配置已保存（新设置下次启动实例时生效）", "ok");
    renderList();
  } catch (err) {
    showFormError(err.message);
  }
});

function showFormError(message) {
  const el = $("formError");
  el.textContent = message;
  el.hidden = false;
}

$("deleteBtn").addEventListener("click", async () => {
  if (!editingId) return;
  if (!window.confirm(`删除实例 ${editingId}？该操作只改配置，不会自动停止正在运行的进程。`)) return;
  const channels = ((state.config && state.config.channels) || []).filter((item) => item.id !== editingId);
  try {
    await saveConfig({ channels });
    closeEditor();
    notice("实例已删除", "ok");
    renderList();
  } catch (err) {
    showFormError(err.message);
  }
});

// New-instance modal: independent component, not the editor form.
async function openNew() {
  const token = Symbol("new");
  openNew.token = token;
  fillSelect($("newTypeSelect"));
  const form = $("newForm");
  form.reset();
  renderCredFields($("newCredFields"), $("newTypeSelect").value, {}, "new-cred-");
  try {
    const result = await api("/api/recommend-port");
    if (openNew.token === token) $("newServicePort").value = result.port;
  } catch (_) { /* the user can type a port */ }
  $("newFormError").hidden = true;
  $("newModal").hidden = false;
}

$("newTypeSelect").addEventListener("change", () => {
  renderCredFields($("newCredFields"), $("newTypeSelect").value, {}, "new-cred-");
});

$("newCancelBtn").addEventListener("click", () => { $("newModal").hidden = true; });

$("newForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = $("newForm");
  const type = $("newTypeSelect").value;
  const credentials = {};
  (CRED_FIELDS[type] || []).forEach((field) => {
    const input = form.elements[`new-cred-${field}`];
    if (input && input.value !== "") credentials[field] = input.value;
  });
  const primary = credentials[PRIMARY_FIELD[type]] || "";
  if (!primary) {
    $("newFormError").textContent = `请填写 ${PRIMARY_FIELD[type] || "主凭据"} 以生成实例 id`;
    $("newFormError").hidden = false;
    return;
  }
  const basic = { enabled: $("newConsumerEnabled").checked };
  if ($("newServicePort").value !== "") basic.servicePort = Number($("newServicePort").value);
  const row = {
    id: `${type}-${primary}`,
    platform: {
      basic: { type, enabled: true },
      credentials,
      options: {},
    },
    consumer: { basic },
  };
  const channels = (state.config && state.config.channels) || [];
  if (channels.some((item) => item.id === row.id)) {
    $("newFormError").textContent = "实例 id 已存在";
    $("newFormError").hidden = false;
    return;
  }
  channels.push(row);
  try {
    await saveConfig({ channels });
    $("newModal").hidden = true;
    notice(`${row.id} 已创建`, "ok");
    renderList();
  } catch (err) {
    $("newFormError").textContent = err.message;
    $("newFormError").hidden = false;
  }
});

async function refreshStatus() {
  try {
    const result = await api("/api/status");
    state.status = result.instances || [];
  } catch (err) {
    notice(err.message, "error");
  }
}

async function load() {
  try {
    const result = await api("/api/config");
    state.config = result.config;
    state.types = result.types || [];
    fillSelect($("typeSelect"));
    $("typeSelect").onchange = () => renderCredFields($("credFields"), $("typeSelect").value, {}, "cred-");
    await refreshStatus();
    renderList();
  } catch (err) {
    notice(err.message, "error");
  }
}

$("reloadBtn").addEventListener("click", load);
$("addBtn").addEventListener("click", openNew);
$("editorClose").addEventListener("click", closeEditor);

load();
