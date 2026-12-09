"use strict";

// Admin UI: plain JS, no build step. Talks to the admin server's /api over
// loopback; no credential is needed in the page.

const CRED_FIELDS = {
  qq: ["appId", "appSecret", "botId"],
  feishu: ["appId", "appSecret"],
  yunhu: ["botId", "token"],
};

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

    const meta = document.createElement("span");
    meta.className = "row-meta";
    meta.textContent = `${row.type || "?"} · :${(row.options && row.options.servicePort) || "—"} · ${row.enabled === false ? "停用" : "启用"}`;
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

function fillTypeSelect() {
  const select = $("typeSelect");
  select.textContent = "";
  const types = state.types.length ? state.types : Object.keys(CRED_FIELDS);
  types.forEach((type) => {
    const option = document.createElement("option");
    option.value = type;
    option.textContent = type;
    select.appendChild(option);
  });
  select.onchange = renderCredFields;
}

function renderCredFields() {
  const wrap = $("credFields");
  wrap.textContent = "";
  const type = $("typeSelect").value;
  (CRED_FIELDS[type] || []).forEach((field) => {
    const label = document.createElement("label");
    label.textContent = field;
    const input = document.createElement("input");
    input.name = `cred-${field}`;
    input.autocomplete = "off";
    label.appendChild(input);
    wrap.appendChild(label);
  });
}

let editingId = null;

function openEditor(row) {
  editingId = row ? row.id : null;
  $("editorTitle").textContent = row ? `编辑实例 ${row.id}` : "新增实例";
  $("deleteBtn").hidden = !row;
  const form = $("editorForm");
  form.id.value = row ? row.id : "";
  form.type.value = row ? row.type : (state.types[0] || "qq");
  form.enabled.checked = row ? row.enabled !== false : true;
  form.trust.value = (row && row.trust) || "";
  const options = (row && row.options) || {};
  form.servicePort.value = options.servicePort || "";
  form.qps.value = options.qps || "";
  form.throttleMs.value = options.throttleMs || "";
  form.mode.value = options.mode || "";
  form.intents.value = options.intents || "";
  // Defaults mirror packages/host/delivery.js: group @-only, text-only.
  const delivery = options.delivery || {};
  form.deliveryEnabled.checked = delivery.enabled !== false;
  form.conversationMode.value = (delivery.conversations && delivery.conversations.mode) || "";
  form.conversationKeys.value = (delivery.conversations && delivery.conversations.keys || []).join(", ");
  form.groupAtOnly.checked = delivery.groupAtOnly !== false;
  const types = Array.isArray(delivery.types) ? delivery.types : ["text"];
  form.typeText.checked = types.includes("text");
  form.typeAttachment.checked = types.includes("attachment");
  renderCredFields();
  const cred = (row && row.credentials) || {};
  Object.keys(cred).forEach((key) => {
    const input = form.elements[`cred-${key}`];
    if (input) input.value = cred[key] == null ? "" : cred[key];
  });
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
  const options = {};
  [["servicePort", Number], ["qps", Number], ["throttleMs", Number], ["intents", Number]].forEach(([key, cast]) => {
    const el = form.elements[key];
    if (el && el.value !== "") options[key] = cast(el.value);
  });
  const mode = form.elements.mode.value.trim();
  if (mode) options.mode = mode;

  const keys = form.conversationKeys.value.split(",").map((s) => s.trim()).filter(Boolean);
  const conversationMode = form.conversationMode.value;
  const types = [];
  if (form.typeText.checked) types.push("text");
  if (form.typeAttachment.checked) types.push("attachment");
  options.delivery = {
    enabled: form.deliveryEnabled.checked,
    groupAtOnly: form.groupAtOnly.checked,
    types,
  };
  if (conversationMode && keys.length) {
    options.delivery.conversations = { mode: conversationMode, keys };
  }

  const row = {
    id: form.id.value.trim(),
    type,
    enabled: form.enabled.checked,
    credentials,
    options,
  };
  const trust = form.trust.value.trim();
  if (trust) row.trust = trust;
  return row;
}

async function saveConfig(config) {
  const result = await api("/api/config", { method: "PUT", body: JSON.stringify(config) });
  state.config = result.config;
  return result;
}

$("editorForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const row = collectForm();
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
    fillTypeSelect();
    await refreshStatus();
    renderList();
  } catch (err) {
    notice(err.message, "error");
  }
}

$("reloadBtn").addEventListener("click", load);
$("addBtn").addEventListener("click", () => openEditor(null));
$("editorClose").addEventListener("click", closeEditor);

load();
