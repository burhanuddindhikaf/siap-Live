/* ═══════════════════════════════════════════════════════════════════════════
   SIAP Live  — script.js  v2.0
   Endpoint baru: /livechat/start, /livechat/poll, /livechat/stop
   Auth: /auth/status, /auth/login (token.json, tidak butuh input manual)
   ═══════════════════════════════════════════════════════════════════════════ */

// ─── State ─────────────────────────────────────────────────────────────────
const State = {
  running: false,
  pollTimer: null,
  backendUrl: "http://127.0.0.1:8000",
  stats: { total: 0, clean: 0, judi: 0, deleted: 0, banned: 0 },
  seenIds: new Set(),
  bannedChannels: new Set(),
  autoMod: false,
  threshold: 0.8,
  autoDelete: true,
  autoBan: false,
  autoNotify: true,
  messagesPerMin: [],
  currentVideoId: null,
  liveChatId: null, // untuk ban (diisi manual di settings jika perlu)
};

// ─── Clock ─────────────────────────────────────────────────────────────────
function startClock() {
  const el = document.getElementById("clock");
  setInterval(() => {
    el.textContent = new Date().toLocaleTimeString("id-ID", { hour12: false });
  }, 1000);
}

// ─── Tab switching ──────────────────────────────────────────────────────────
function switchTab(tab, btn) {
  document
    .querySelectorAll(".tab-content")
    .forEach((el) => el.classList.remove("active"));
  document
    .querySelectorAll(".nav-item")
    .forEach((el) => el.classList.remove("active"));
  document.getElementById(`tab-${tab}`).classList.add("active");
  btn.classList.add("active");
  const titles = {
    dashboard: "Dashboard",
    livechat: "Live Chat",
    deleted: "Dihapus",
    banned: "Banned",
    settings: "Pengaturan",
  };
  document.getElementById("page-title").textContent = titles[tab] || tab;
}

// ─── Toast ──────────────────────────────────────────────────────────────────
function toast(message, type = "info", duration = 3500) {
  const icons = { success: "✅", danger: "🚨", warn: "⚠️", info: "ℹ️" };
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.innerHTML = `<span>${icons[type] || "•"}</span><span>${message}</span>`;
  document.getElementById("toast-container").appendChild(el);
  setTimeout(() => {
    el.classList.add("removing");
    setTimeout(() => el.remove(), 300);
  }, duration);
}

// ─── Desktop notification ───────────────────────────────────────────────────
function desktopNotify(title, body) {
  if (!State.autoNotify) return;
  if (Notification.permission === "granted") {
    new Notification(title, { body });
  } else if (Notification.permission !== "denied") {
    Notification.requestPermission().then((p) => {
      if (p === "granted") new Notification(title, { body });
    });
  }
}

// ─── Extract video ID ───────────────────────────────────────────────────────
function extractVideoId(input) {
  if (!input) return null;
  const pats = [
    /[?&]v=([a-zA-Z0-9_-]{11})/,
    /youtu\.be\/([a-zA-Z0-9_-]{11})/,
    /embed\/([a-zA-Z0-9_-]{11})/,
    /^([a-zA-Z0-9_-]{11})$/,
  ];
  for (const p of pats) {
    const m = input.match(p);
    if (m) return m[1];
  }
  return null;
}

// ─── Backend health ─────────────────────────────────────────────────────────
async function checkBackend() {
  State.backendUrl =
    document.getElementById("backend-url")?.value?.trim() ||
    "http://127.0.0.1:8000";
  const dot = document.getElementById("backend-dot");
  const stat = document.getElementById("backend-status");
  try {
    const res = await fetch(`${State.backendUrl}/health`, {
      signal: AbortSignal.timeout(4000),
    });
    const data = await res.json();
    dot.className = "status-dot online";
    stat.textContent = "Backend online";

    // Update model info jika di tab settings
    if (document.getElementById("model-status-val")) {
      document.getElementById("model-status-val").textContent =
        data.model_loaded ? "✅ Loaded" : "⚠️ Tidak ada";
      document.getElementById("vect-status-val").textContent =
        data.vectorizer_loaded ? "✅ Loaded" : "⚠️ Tidak ada";
      document.getElementById("gapi-status-val").textContent = "✅ pytchat";
    }
    return true;
  } catch (_) {
    dot.className = "status-dot";
    stat.textContent = "Backend offline";
    return false;
  }
}

async function fetchModelInfo() {
  try {
    const res = await fetch(`${State.backendUrl}/health`);
    const data = await res.json();
    document.getElementById("model-status-val").textContent = data.model_loaded
      ? "✅ Loaded"
      : "⚠️ Tidak ada";
    document.getElementById("vect-status-val").textContent =
      data.vectorizer_loaded ? "✅ Loaded" : "⚠️ Tidak ada";
    document.getElementById("gapi-status-val").textContent = "✅ pytchat aktif";
    toast("Status model diperbarui", "success");
  } catch (_) {
    toast("Gagal mengambil info model", "danger");
  }
}

// ─── Predict ────────────────────────────────────────────────────────────────
async function predictText(text) {
  try {
    const res = await fetch(`${State.backendUrl}/predict`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) throw new Error(await res.text());
    return await res.json();
  } catch (err) {
    console.error("Predict error:", err);
    return null;
  }
}

// ─── OAuth Login ─────────────────────────────────────────────────────────────
async function doOAuthLogin() {
  toast("Membuka browser untuk login Google…", "info", 6000);
  try {
    const res = await fetch(`${State.backendUrl}/auth/login`, {
      method: "POST",
    });
    const data = await res.json();
    if (res.ok) {
      toast("✅ Login berhasil! Token disimpan.", "success", 5000);
      document.getElementById("oauth-status").textContent = "✅ Terautentikasi";
    } else {
      toast(`Login gagal: ${data.detail}`, "danger");
    }
  } catch (err) {
    toast(`Error: ${err.message}`, "danger");
  }
}

async function doOAuthLogout() {
  toast("Memproses logout OAuth…", "info", 4000);
  try {
    const res = await fetch(`${State.backendUrl}/auth/logout`, {
      method: "POST",
    });
    const data = await res.json();
    if (res.ok) {
      toast(data.message || "Logout berhasil.", "success", 5000);
      document.getElementById("oauth-status").textContent = "❌ Belum login";
      document.getElementById("oauth-status").style.color = "var(--danger)";
    } else {
      toast(`Logout gagal: ${data.detail}`, "danger");
    }
  } catch (err) {
    toast(`Error: ${err.message}`, "danger");
  }
}

async function checkAuthStatus() {
  try {
    const res = await fetch(`${State.backendUrl}/auth/status`);
    const data = await res.json();
    const el = document.getElementById("oauth-status");
    if (el) {
      el.textContent = data.authenticated
        ? "✅ Terautentikasi"
        : "❌ Belum login";
      el.style.color = data.authenticated ? "var(--accent)" : "var(--danger)";
    }
    return data.authenticated;
  } catch (_) {
    return false;
  }
}

async function autoFillLiveChatId() {
  const urlInput = document.getElementById("video-url")?.value?.trim();
  if (!urlInput) return;

  const videoId = extractVideoId(urlInput);
  if (!videoId) return;

  const liveChatInput = document.getElementById("live-chat-id-input");
  if (!liveChatInput) return;
  if (liveChatInput.value.trim()) return;

  const online = await checkBackend();
  if (!online) return;

  const authenticated = await checkAuthStatus();
  if (!authenticated) {
    toast("Login OAuth dulu untuk mengambil Live Chat ID.", "warn", 5000);
    return;
  }

  try {
    const res = await fetch(
      `${State.backendUrl}/auth/livechat-id?video_id=${encodeURIComponent(
        videoId
      )}`
    );
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.detail || `HTTP ${res.status}`);
    }
    liveChatInput.value = data.live_chat_id;
    toast("Live Chat ID terisi otomatis.", "success", 2500);
  } catch (err) {
    console.warn("Auto fill Live Chat ID gagal:", err);
  }
}

// ─── Start Moderation ────────────────────────────────────────────────────────
async function startModeration() {
  const urlInput = document.getElementById("video-url").value.trim();
  if (!urlInput) return toast("Masukkan URL YouTube atau Video ID", "warn");

  const videoId = extractVideoId(urlInput);
  if (!videoId) return toast("URL/ID tidak valid", "danger");

  await autoFillLiveChatId();

  const online = await checkBackend();
  if (!online) return;

  // Mulai pytchat di backend
  try {
    const res = await fetch(`${State.backendUrl}/livechat/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ video_id: videoId }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || `HTTP ${res.status}`);
    }
  } catch (err) {
    return toast(`Gagal memulai pytchat: ${err.message}`, "danger");
  }

  State.running = true;
  State.currentVideoId = videoId;
  State.seenIds.clear();

  document.getElementById("btn-start").disabled = true;
  document.getElementById("btn-stop").disabled = false;
  document.getElementById("live-indicator").style.display = "flex";
  document.getElementById("stream-dot").className = "status-dot live";
  document.getElementById("stream-status").textContent = `Video: ${videoId}`;

  toast("Moderasi dimulai via pytchat", "success");
  removeEmpty("livechat-list");

  // Mulai polling /livechat/poll
  pollMessages();
}

// ─── Stop Moderation ─────────────────────────────────────────────────────────
async function stopModeration() {
  State.running = false;
  clearTimeout(State.pollTimer);

  try {
    await fetch(`${State.backendUrl}/livechat/stop`, { method: "POST" });
  } catch (_) {}

  document.getElementById("btn-start").disabled = false;
  document.getElementById("btn-stop").disabled = true;
  document.getElementById("live-indicator").style.display = "none";
  document.getElementById("stream-dot").className = "status-dot";
  document.getElementById("stream-status").textContent = "Tidak ada stream";

  toast("Moderasi dihentikan", "warn");
}

// ─── Poll /livechat/poll ──────────────────────────────────────────────────────
async function pollMessages() {
  if (!State.running) return;
  const interval =
    parseInt(document.getElementById("poll-interval")?.value || 4) * 1000;

  try {
    const res = await fetch(
      `${State.backendUrl}/livechat/poll?max_messages=100`
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    // Update status
    if (!data.active && State.running) {
      toast("Pytchat: stream mungkin sudah berakhir", "warn");
    }

    for (const msg of data.messages) {
      if (State.seenIds.has(msg.id)) continue;
      State.seenIds.add(msg.id);
      await processMessage(msg);
    }

    // Tampilkan jumlah di queue backend
    if (data.remaining > 0) {
      document.getElementById(
        "stream-status"
      ).textContent = `Video: ${State.currentVideoId} · antrian: ${data.remaining}`;
    }
  } catch (err) {
    console.error("Poll error:", err);
  }

  if (State.running) {
    State.pollTimer = setTimeout(pollMessages, interval);
  }
}

// ─── Process satu pesan ───────────────────────────────────────────────────────
async function processMessage(msg) {
  const prediction = await predictText(msg.text);
  if (!prediction) return;

  const isJudi = prediction.label === "judi";
  const highConf = prediction.confidence >= State.threshold;

  State.stats.total++;
  if (isJudi) State.stats.judi++;
  else State.stats.clean++;
  updateStats();

  State.messagesPerMin.push(Date.now());
  State.messagesPerMin = State.messagesPerMin.filter(
    (t) => Date.now() - t < 60000
  );

  addChatMessage("livechat-list", msg, prediction, isJudi);
  addActivity(msg.author, prediction.label, prediction.confidence);

  document.getElementById("livechat-badge").textContent = State.stats.total;

  if (isJudi && highConf && State.autoMod) {
    if (State.autoDelete) await handleDelete(msg.id, msg.author, msg.text);
    if (
      State.autoBan &&
      msg.author_channel_id &&
      !State.bannedChannels.has(msg.author_channel_id)
    ) {
      await handleBan(msg.author_channel_id, msg.author);
    }
    desktopNotify(
      "🚨 Promosi Judi",
      `${msg.author}: "${msg.text.slice(0, 80)}"`
    );
  }
}

// ─── Render chat card ─────────────────────────────────────────────────────────
function addChatMessage(listId, msg, prediction, isJudi) {
  const list = document.getElementById(listId);
  removeEmpty(list);

  const time = new Date(msg.published_at || Date.now()).toLocaleTimeString(
    "id-ID",
    { hour12: false }
  );
  const initials = (msg.author || "?").slice(0, 2).toUpperCase();
  const confPct = Math.round(prediction.confidence * 100);

  const card = document.createElement("div");
  card.className = `chat-msg${isJudi ? " judi" : ""}`;
  card.dataset.id = msg.id;
  card.dataset.channelId = msg.author_channel_id || "";
  card.innerHTML = `
    <div class="msg-header">
      <div class="msg-avatar">
        ${
          msg.author_profile_image
            ? `<img src="${msg.author_profile_image}" alt="${initials}" loading="lazy" />`
            : initials
        }
      </div>
      <span class="msg-author">${escHtml(msg.author)}</span>
      <span class="msg-label ${
        prediction.label
      }">${prediction.label.toUpperCase()}</span>
      <span class="msg-label conf">${confPct}%</span>
      <span class="msg-time">${time}</span>
    </div>
    <div class="msg-text">${escHtml(msg.text)}</div>
    <div class="msg-actions">
      <button class="msg-btn delete" onclick="manualDelete('${escAttr(
        msg.id
      )}', '${escAttr(msg.author)}', '${escAttr(
    msg.text
  )}', this)">🗑 Hapus</button>
      <button class="msg-btn ban"    onclick="manualBan('${escAttr(
        msg.author_channel_id
      )}', '${escAttr(msg.author)}', this)">🚫 Ban</button>
    </div>`;
  list.prepend(card);

  const cards = list.querySelectorAll(".chat-msg");
  if (cards.length > 300) cards[cards.length - 1].remove();
}

// ─── Activity log ────────────────────────────────────────────────────────────
function addActivity(author, label, confidence) {
  const log = document.getElementById("activity-log");
  removeEmpty(log);
  const el = document.createElement("div");
  el.className = "activity-item";
  el.innerHTML = `
    <span class="a-time">${new Date().toLocaleTimeString("id-ID", {
      hour12: false,
    })}</span>
    <span class="a-badge ${label}">${label}</span>
    <span>${escHtml(author)} (${Math.round(confidence * 100)}%)</span>`;
  log.prepend(el);
  const items = log.querySelectorAll(".activity-item");
  if (items.length > 100) items[items.length - 1].remove();
}

// ─── Manual actions ──────────────────────────────────────────────────────────
async function manualDelete(msgId, author, text, btn) {
  if (!msgId) return;
  btn.disabled = true;
  btn.textContent = "…";
  await handleDelete(msgId, author, text);
  btn.textContent = "✓";
}

async function manualBan(channelId, author, btn) {
  if (!channelId) return toast("Channel ID tidak tersedia", "warn");
  btn.disabled = true;
  btn.textContent = "…";
  await handleBan(channelId, author);
  btn.textContent = "✓";
}

async function handleDelete(msgId, author, text = "") {
  // UI: tandai dihapus
  const card = document.querySelector(
    `.chat-msg[data-id="${CSS.escape(msgId)}"]`
  );
  if (card) card.classList.add("deleted");
  logDeleted({ id: msgId, author, text });
  State.stats.deleted++;
  updateStats();

  // API call ke backend
  try {
    const res = await fetch(`${State.backendUrl}/moderate/delete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message_id: msgId }),
    });
    if (res.ok) {
      if (card) card.remove();
      addActivityBadge(author, "delete");
      toast(`Dihapus: ${author}`, "warn");
    } else {
      const err = await res.json().catch(() => ({}));
      // Jika 500 karena belum login → beri petunjuk
      if (err.detail?.includes("token") || err.detail?.includes("Token")) {
        toast("Belum login OAuth. Buka Settings → Login OAuth.", "warn", 6000);
      } else {
        toast(`Gagal hapus: ${err.detail || res.status}`, "danger");
      }
    }
  } catch (err) {
    toast(`Delete error: ${err.message}`, "danger");
  }
}

async function handleBan(channelId, author) {
  if (State.bannedChannels.has(channelId)) return;
  State.bannedChannels.add(channelId);
  addBannedCard({ author, channelId });
  State.stats.banned++;
  updateStats();

  const liveChatId =
    document.getElementById("live-chat-id-input")?.value?.trim() || "";

  try {
    const res = await fetch(`${State.backendUrl}/moderate/ban`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        channel_id: channelId,
        live_chat_id: liveChatId,
        ban_type: "temporary",
        ban_seconds: parseInt(
          document.getElementById("ban-duration")?.value || 300
        ),
      }),
    });
    if (res.ok) {
      addActivityBadge(author, "ban");
      toast(`🚫 Banned: ${author}`, "danger", 4000);
    } else {
      const err = await res.json().catch(() => ({}));
      if (err.detail?.includes("token") || err.detail?.includes("Token")) {
        toast("Belum login OAuth untuk ban. Buka Settings.", "warn", 6000);
      } else {
        toast(`Gagal ban: ${err.detail || res.status}`, "danger");
      }
    }
  } catch (err) {
    toast(`Ban error: ${err.message}`, "danger");
  }
}

function logDeleted({ id, author, text }) {
  const list = document.getElementById("deleted-list");
  removeEmpty(list);
  const card = document.createElement("div");
  card.className = "chat-msg deleted";
  card.innerHTML = `
    <div class="msg-header">
      <span class="msg-author">${escHtml(author)}</span>
      <span class="msg-label judi">DIHAPUS</span>
      <span class="msg-time">${new Date().toLocaleTimeString("id-ID", {
        hour12: false,
      })}</span>
    </div>
    <div class="msg-text">${escHtml(text)}</div>`;
  list.prepend(card);
  const b = document.getElementById("deleted-badge");
  b.textContent = parseInt(b.textContent || 0) + 1;
}

function addBannedCard({ author, channelId, reason = "Promosi Judi" }) {
  const list = document.getElementById("banned-list");
  removeEmpty(list);
  const initials = (author || "?").slice(0, 2).toUpperCase();
  const card = document.createElement("div");
  card.className = "banned-card";
  card.innerHTML = `
    <div class="banned-avatar">${initials}</div>
    <div class="banned-info">
      <div class="banned-name">${escHtml(author)}</div>
      <div class="banned-meta">${escHtml(
        channelId
      )} · ${new Date().toLocaleTimeString("id-ID")}</div>
      <div class="banned-meta">${escHtml(reason)}</div>
    </div>
    <span class="banned-tag">banned</span>`;
  list.prepend(card);
  const b = document.getElementById("banned-badge");
  b.textContent = parseInt(b.textContent || 0) + 1;
}

function addActivityBadge(author, type) {
  const log = document.getElementById("activity-log");
  const el = document.createElement("div");
  el.className = "activity-item";
  el.innerHTML = `
    <span class="a-time">${new Date().toLocaleTimeString("id-ID", {
      hour12: false,
    })}</span>
    <span class="a-badge ${type}">${
    type === "delete" ? "🗑 HAPUS" : "🚫 BAN"
  }</span>
    <span>${escHtml(author)}</span>`;
  log.prepend(el);
}

// ─── Stats ────────────────────────────────────────────────────────────────────
function updateStats() {
  const s = State.stats;
  document.getElementById("stat-total").textContent = s.total;
  document.getElementById("stat-clean").textContent = s.clean;
  document.getElementById("stat-judi").textContent = s.judi;
  document.getElementById("stat-deleted").textContent = s.deleted;
  const pct = s.total > 0 ? Math.round((s.judi / s.total) * 100) : 0;
  document.getElementById("stat-judi-pct").textContent = `${pct}%`;
  document.getElementById("stat-banned-val").textContent = `${s.banned} banned`;
  document.getElementById(
    "stat-total-rate"
  ).textContent = `+${State.messagesPerMin.length}/min`;
}

// ─── Auto-mod ─────────────────────────────────────────────────────────────────
function toggleAutoMod(el) {
  State.autoMod = el.checked;
  document.getElementById("automod-opts").style.display = el.checked
    ? "flex"
    : "none";
  toast(
    el.checked ? "Auto-moderasi aktif" : "Auto-moderasi nonaktif",
    el.checked ? "success" : "warn"
  );
}

function updateThreshold(el) {
  State.threshold = parseFloat(el.value);
  document.getElementById("threshold-val").textContent =
    State.threshold.toFixed(2);
}

// ─── Filter ──────────────────────────────────────────────────────────────────
function applyFilter() {
  const only = document.getElementById("filter-judi").checked;
  document.querySelectorAll("#livechat-list .chat-msg").forEach((card) => {
    card.style.display = only
      ? card.classList.contains("judi")
        ? ""
        : "none"
      : "";
  });
}

// ─── Util ─────────────────────────────────────────────────────────────────────
function clearPanel(listId) {
  document.getElementById(
    listId
  ).innerHTML = `<div class="chat-empty"><p>Panel dikosongkan</p></div>`;
}

function removeEmpty(el) {
  if (!el) return;
  const target = typeof el === "string" ? document.getElementById(el) : el;
  target
    ?.querySelectorAll(".chat-empty, .activity-empty")
    .forEach((e) => e.remove());
}

function escHtml(s) {
  if (!s) return "";
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escAttr(s) {
  if (!s) return "";
  return String(s).replace(/'/g, "\\'").replace(/"/g, '\\"');
}

// ─── Sync checkboxes → State ──────────────────────────────────────────────────
document.addEventListener("change", (e) => {
  if (e.target.id === "opt-delete") State.autoDelete = e.target.checked;
  if (e.target.id === "opt-ban") State.autoBan = e.target.checked;
  if (e.target.id === "opt-notify") State.autoNotify = e.target.checked;
});

// ─── Init ─────────────────────────────────────────────────────────────────────
document.addEventListener("DOMContentLoaded", () => {
  startClock();
  checkBackend();
  checkAuthStatus();
  Notification.requestPermission();
});
