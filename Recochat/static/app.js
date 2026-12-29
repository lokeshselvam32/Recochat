(() => {
  "use strict";

  const ADMIN_EMAILS = new Set(["adminloki@gmail.com"]);
  const STORAGE_CHATS_KEY = "recochat_chats_v1";
  const STORAGE_THEME_KEY = "recochat_theme";
  const STORAGE_USAGE_KEY = "recochat_daily_usage";
  const GREETINGS = [
    (n) => `Hi ${n}!`,
    (n) => `Hello ${n}!`,
    (n) => `What's up ${n}!`,
    (n) => `Hey ${n}!`,
  ];

  const state = {
    user: null,
    chats: [],
    activeChatId: null,
    searchQuery: "",
    editingChatId: null,
    attachments: [],
    isSending: false,
    authMode: "login",
    papers: [],
    selectedIndices: new Set(),
    problem: null,
    analysis: null,
    analytics: null,
    litMapGaps: [],
    query: "",
    syncVersion: -1,
    syncTimer: null,
    syncInFlight: false,
  };

  const LIVE_SYNC_INTERVAL_MS = 3000;
  const syncChannel =
    typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel("recochat-sync")
      : null;

  function broadcastSync(version) {
    if (syncChannel && state.user) {
      try {
        syncChannel.postMessage({ userId: state.user.id, version });
      } catch {
        // ignore closed channel errors
      }
    }
  }

  // --- DOM Helpers ---
  const $ = (id) => document.getElementById(id);

  const els = {
    appShell: $("app-shell"),
    sidebarBackdrop: $("sidebar-backdrop"),
    sidebarCollapseBtn: $("sidebar-collapse-btn"),
    sidebarReopenBtn: $("sidebar-reopen-btn"),
    newChatBtn: $("new-chat-btn"),
    chatSearchInput: $("chat-search-input"),
    chatHistoryList: $("chat-history-list"),
    userAvatar: $("user-avatar"),
    userName: $("user-name"),
    userStatus: $("user-status"),
    settingsBtn: $("settings-btn"),
    themeToggleBtn: $("theme-toggle-btn"),
    footerAuthBtn: $("footer-auth-btn"),
    topbarAdminBtn: $("topbar-admin-btn"),
    analystOpenBtn: $("analyst-open-btn"),
    topbarLoginBtn: $("topbar-login-btn"),
    topbarSignupBtn: $("topbar-signup-btn"),
    topbarLogoutBtn: $("topbar-logout-btn"),
    centerStage: $("center-stage"),
    emptyState: $("empty-state"),
    emptyHeading: $("empty-heading"),
    chatMessages: $("chat-messages"),
    typingIndicator: $("typing-indicator"),
    statusToast: $("status-toast"),
    composerCard: $("composer-card"),
    attachmentChips: $("attachment-chips"),
    attachMenuBtn: $("attach-menu-btn"),
    attachPopup: $("attach-popup"),
    uploadFilesAction: $("upload-files-action"),
    uploadFolderAction: $("upload-folder-action"),
    fileUploadInput: $("file-upload-input"),
    folderUploadInput: $("folder-upload-input"),
    composerInput: $("composer-input"),
    discoverPapersBtn: $("discover-papers-btn"),
    voiceBtn: $("voice-btn"),
    sendBtn: $("send-btn"),
    // Auth modal
    authModal: $("auth-modal"),
    authModalTitle: $("auth-modal-title"),
    authForm: $("auth-form"),
    authNameField: $("auth-name-field"),
    authNameInput: $("auth-name-input"),
    authEmailInput: $("auth-email-input"),
    authPasswordInput: $("auth-password-input"),
    authError: $("auth-error"),
    authSubmitBtn: $("auth-submit-btn"),
    authSwitchText: $("auth-switch-text"),
    authSwitchBtn: $("auth-switch-btn"),
    // Settings modal
    settingsModal: $("settings-modal"),
    settingsAvatar: $("settings-avatar"),
    settingsProfileName: $("settings-profile-name"),
    settingsProfileEmail: $("settings-profile-email"),
    dailyUsageCount: $("daily-usage-count"),
    dailyUsageBar: $("daily-usage-bar"),
    feedbackSection: $("feedback-section"),
    feedbackInput: $("feedback-input"),
    feedbackSendBtn: $("feedback-send-btn"),
    feedbackStatus: $("feedback-status"),
    adminPanelSection: $("admin-panel-section"),
    adminPanelBtn: $("admin-panel-btn"),
    adminModal: $("admin-modal"),
    adminDbPill: $("admin-db-pill"),
    adminPanelDetails: $("admin-panel-details"),
    // Delete confirmation modal
    deleteConfirmModal: $("delete-confirm-modal"),
    deleteConfirmMessage: $("delete-confirm-message"),
    deleteCancelBtn: $("delete-cancel-btn"),
    deleteConfirmBtn: $("delete-confirm-btn"),
    // Logout confirmation modal
    logoutConfirmModal: $("logout-confirm-modal"),
    logoutCancelBtn: $("logout-cancel-btn"),
    logoutConfirmBtn: $("logout-confirm-btn"),
    // Analyst modal
    analystModal: $("analyst-modal"),
    analystStatusPill: $("analyst-status-pill"),
    dashCollectedCount: $("dash-collected-count"),
    dashSelectedCount: $("dash-selected-count"),
    dashGapsCount: $("dash-gaps-count"),
    analystTopicInput: $("analyst-topic-input"),
    runObjectivesBtn: $("run-objectives-btn"),
    objectivesOutput: $("objectives-output"),
    discoveryQueryInput: $("discovery-query-input"),
    runDiscoveryBtn: $("run-discovery-btn"),
    selectTopPapersBtn: $("select-top-papers-btn"),
    discoveryChartBox: $("discovery-chart-box"),
    discoveryList: $("discovery-list"),
    runCompareBtn: $("run-compare-btn"),
    compareOutput: $("compare-output"),
    gapsOutput: $("gaps-output"),
    runAnalyticsBtn: $("run-analytics-btn"),
    analyticsChartBox: $("analytics-chart-box"),
    dlDashboardPdfBtn: $("dl-dashboard-pdf-btn"),
    dlOverallDashBtn: $("dl-overall-dash-btn"),
    dlTopicPdfBtn: $("dl-topic-pdf-btn"),
    dlDiscoveryPdfBtn: $("dl-discovery-pdf-btn"),
    dlComparativePdfBtn: $("dl-comparative-pdf-btn"),
    dlGapsPdfBtn: $("dl-gaps-pdf-btn"),
    dlAnalyticsPdfBtn: $("dl-analytics-pdf-btn"),
    copyTopicBtn: $("copy-topic-btn"),
    copyDiscoveryBtn: $("copy-discovery-btn"),
    copyComparativeBtn: $("copy-comparative-btn"),
    copyGapsBtn: $("copy-gaps-btn"),
    copyAnalyticsBtn: $("copy-analytics-btn"),
    copyReportBtn: $("copy-report-btn"),
    exportPdfBtn: $("export-pdf-btn"),
    exportDocxBtn: $("export-docx-btn"),
    exportCsvBtn: $("export-csv-btn"),
    exportSummaryPdfBtn: $("export-summary-pdf-btn"),
    reportStatus: $("report-status"),
  };

  // --- Utilities ---
  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatMarkdown(text) {
    let html = escapeHtml(text);
    html = html.replace(/```([\s\S]*?)```/g, (_, code) => `<pre><code>${code.trim()}</code></pre>`);
    html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
    html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    html = html.replace(/\*([^*]+)\*/g, "<em>$1</em>");
    html = html.replace(/^###\s+(.+)$/gm, "<h4>$1</h4>");
    html = html.replace(/^##\s+(.+)$/gm, "<h3>$1</h3>");
    html = html.replace(/^#\s+(.+)$/gm, "<h3>$1</h3>");
    const paragraphs = html.split(/\n{2,}/).map((block) => {
      if (block.startsWith("<pre>") || block.startsWith("<h3") || block.startsWith("<h4")) {
        return block;
      }
      return `<p>${block.replace(/\n/g, "<br/>")}</p>`;
    });
    return paragraphs.join("");
  }

  function showToast(msg, isError = false) {
    if (!msg) {
      els.statusToast.classList.add("hidden");
      return;
    }
    els.statusToast.textContent = msg;
    els.statusToast.classList.toggle("error", isError);
    els.statusToast.classList.remove("hidden");
  }

  async function apiJson(url, options = {}) {
    const res = await fetch(url, options);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  async function downloadPdfFromSection(section, query, data, filename) {
    const res = await fetch("/api/report/section", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ section, query, data }),
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || "PDF generation failed.");
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // --- Theme ---
  function applyTheme(theme) {
    const t = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", t);
    localStorage.setItem(STORAGE_THEME_KEY, t);
    els.themeToggleBtn.textContent = t === "dark" ? "☀️" : "🌙";
    els.themeToggleBtn.title = t === "dark" ? "Switch to light mode" : "Switch to dark mode";
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme");
    applyTheme(current === "dark" ? "light" : "dark");
  }

  // --- Daily Usage ---
  function getTodayKey() {
    return new Date().toISOString().slice(0, 10);
  }

  function getDailyUsage() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_USAGE_KEY) || "{}");
      return raw.date === getTodayKey() ? Number(raw.count || 0) : 0;
    } catch {
      return 0;
    }
  }

  function incrementDailyUsage() {
    const count = getDailyUsage() + 1;
    localStorage.setItem(STORAGE_USAGE_KEY, JSON.stringify({ date: getTodayKey(), count }));
    renderUsage();
  }

  function renderUsage() {
    const count = getDailyUsage();
    els.dailyUsageCount.textContent = String(count);
    const pct = Math.min(100, Math.round((count / 50) * 100));
    els.dailyUsageBar.style.width = `${pct}%`;
  }

  // --- Auth & User UI ---
  function renderUserUI() {
    const user = state.user;
    if (user) {
      const displayName = user.name || user.username || "User";
      const email = user.email || user.username || "";
      const initial = displayName.charAt(0).toUpperCase();
      els.userAvatar.textContent = initial;
      els.userName.textContent = displayName;
      els.userStatus.textContent = email;
      els.settingsAvatar.textContent = initial;
      els.settingsProfileName.textContent = displayName;
      els.settingsProfileEmail.textContent = email || "Signed in";
      els.topbarLoginBtn.classList.add("hidden");
      els.topbarSignupBtn.classList.add("hidden");
      els.topbarLogoutBtn.classList.remove("hidden");
      els.footerAuthBtn.title = "Log out";
      const fn = GREETINGS[Math.floor(Math.random() * GREETINGS.length)];
      els.emptyHeading.textContent = fn(displayName);
      const isAdmin = Boolean(user.is_admin || ADMIN_EMAILS.has(email.toLowerCase()));
      els.adminPanelSection.classList.toggle("hidden", !isAdmin);
      if (els.topbarAdminBtn) {
        els.topbarAdminBtn.classList.toggle("hidden", !isAdmin);
      }
      if (els.feedbackSection) {
        els.feedbackSection.classList.toggle("hidden", isAdmin);
      }
    } else {
      els.userAvatar.textContent = "G";
      els.userName.textContent = "Guest";
      els.userStatus.textContent = "Guest / Optional sign in";
      els.settingsAvatar.textContent = "G";
      els.settingsProfileName.textContent = "Guest";
      els.settingsProfileEmail.textContent = "Not signed in";
      els.topbarLoginBtn.classList.remove("hidden");
      els.topbarSignupBtn.classList.remove("hidden");
      els.topbarLogoutBtn.classList.add("hidden");
      els.footerAuthBtn.title = "Log in";
      els.emptyHeading.textContent = "Recochat";
      els.adminPanelSection.classList.add("hidden");
      if (els.topbarAdminBtn) {
        els.topbarAdminBtn.classList.add("hidden");
      }
      if (els.feedbackSection) {
        els.feedbackSection.classList.remove("hidden");
      }
    }
  }

  async function refreshAuth() {
    try {
      const data = await apiJson("/api/auth/me");
      state.user = data.user || null;
    } catch {
      state.user = null;
    }
    renderUserUI();
    await loadChats();
    if (state.user) {
      startLiveSync();
    } else {
      stopLiveSync();
    }
  }

  function openAuthModal(mode = "login") {
    state.authMode = mode;
    const isSignup = mode === "signup";
    els.authModalTitle.textContent = isSignup ? "Create your Recochat account" : "Log in to Recochat";
    els.authNameField.classList.toggle("hidden", !isSignup);
    els.authSubmitBtn.textContent = isSignup ? "Sign up" : "Log in";
    els.authSwitchText.textContent = isSignup ? "Already have an account?" : "Don't have an account?";
    els.authSwitchBtn.textContent = isSignup ? "Log in" : "Sign up";
    els.authError.classList.add("hidden");
    els.authModal.classList.remove("hidden");
  }

  async function handleAuthSubmit(e) {
    e.preventDefault();
    els.authError.classList.add("hidden");
    const email = els.authEmailInput.value.trim();
    const password = els.authPasswordInput.value;
    const name = els.authNameInput.value.trim();
    const endpoint = state.authMode === "signup" ? "/api/auth/register" : "/api/auth/login";
    try {
      const data = await apiJson(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, username: email, password }),
      });
      state.user = data.user;
      state.syncVersion = -1;
      renderUserUI();
      closeModal("auth-modal");
      els.authForm.reset();
      await loadChats();
      startLiveSync();
    } catch (err) {
      els.authError.textContent = err.message;
      els.authError.classList.remove("hidden");
    }
  }

  async function handleLogout() {
    try {
      await apiJson("/api/auth/logout", { method: "POST" });
    } catch {
      // ignore
    }
    stopLiveSync();
    state.user = null;
    state.syncVersion = -1;
    renderUserUI();
    await loadChats();
  }

  // --- Chat History Persistence ---
  function saveLocalChats() {
    localStorage.setItem(STORAGE_CHATS_KEY, JSON.stringify(state.chats.slice(0, 40)));
  }

  async function loadChats() {
    let local = [];
    try {
      local = JSON.parse(localStorage.getItem(STORAGE_CHATS_KEY) || "[]");
      if (!Array.isArray(local)) local = [];
    } catch {
      local = [];
    }

    if (state.user) {
      try {
        const res = await apiJson("/api/history");
        if (typeof res.sync_version === "number") {
          state.syncVersion = res.sync_version;
        }
        const existingByServerId = new Map(
          state.chats.filter((c) => c.serverId).map((c) => [c.serverId, c])
        );
        const serverItems = (res.items || []).map((item) => {
          const prev = existingByServerId.get(item.id);
          return {
            id: prev ? prev.id : `srv-${item.id}`,
            serverId: item.id,
            title: item.title,
            messages: prev && prev.loaded ? prev.messages : [],
            loaded: Boolean(prev && prev.loaded),
            updatedAt: item.updated_at || item.created_at || "",
          };
        });
        state.chats = serverItems.length ? serverItems : local;
      } catch {
        state.chats = local;
      }
    } else {
      state.chats = local;
    }
    renderChatHistory();
  }

  async function persistChatToServer(chat) {
    if (!state.user || !chat.messages.length) return;
    try {
      if (chat.serverId) {
        const res = await apiJson(`/api/history/${chat.serverId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: chat.title,
            payload: { messages: chat.messages },
          }),
        });
        if (typeof res.sync_version === "number") {
          state.syncVersion = res.sync_version;
          broadcastSync(res.sync_version);
        }
      } else {
        const res = await apiJson("/api/history", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: chat.title,
            kind: "chat",
            payload: { messages: chat.messages },
          }),
        });
        if (res.item && res.item.id) {
          chat.serverId = res.item.id;
          chat.loaded = true;
        }
        if (typeof res.sync_version === "number") {
          state.syncVersion = res.sync_version;
          broadcastSync(res.sync_version);
        }
      }
    } catch {
      // silent fallback to localStorage
    }
  }

  async function checkLiveSync() {
    if (!state.user || state.syncInFlight || state.isSending) return;
    if (document.visibilityState === "hidden") return;
    state.syncInFlight = true;
    try {
      const active = getActiveChat();
      const params = new URLSearchParams({
        since: String(state.syncVersion),
      });
      if (active && active.serverId) {
        params.set("active_id", String(active.serverId));
      }
      const res = await apiJson(`/api/sync?${params.toString()}`);
      if (!res || !res.changed) return;

      const prevVersion = state.syncVersion;
      if (typeof res.version === "number") {
        state.syncVersion = res.version;
      }
      if (state.editingChatId) return;

      const existingByServerId = new Map(
        state.chats.filter((c) => c.serverId).map((c) => [c.serverId, c])
      );
      const nextChats = (res.items || []).map((item) => {
        const prev = existingByServerId.get(item.id);
        const updatedAt = item.updated_at || item.created_at || "";
        const changedOnServer = !prev || prev.updatedAt !== updatedAt;
        return {
          id: prev ? prev.id : `srv-${item.id}`,
          serverId: item.id,
          title: item.title,
          messages: prev && prev.loaded ? prev.messages : [],
          loaded: prev ? (changedOnServer ? false : prev.loaded) : false,
          updatedAt,
        };
      });

      const activeServerId = active && active.serverId ? active.serverId : null;
      state.chats = nextChats;

      let shouldRenderConversation = false;
      if (activeServerId !== null) {
        const matchingChat = state.chats.find((c) => c.serverId === activeServerId);
        if (!matchingChat) {
          state.activeChatId = null;
          shouldRenderConversation = true;
        } else if (res.active_item && res.active_item.id === activeServerId) {
          const serverMessages = (res.active_item.payload && res.active_item.payload.messages) || [];
          const prevJson = JSON.stringify(matchingChat.messages || []);
          const nextJson = JSON.stringify(serverMessages);
          matchingChat.title = res.active_item.title;
          matchingChat.updatedAt = res.active_item.updated_at || res.active_item.created_at || matchingChat.updatedAt;
          matchingChat.loaded = true;
          if (prevJson !== nextJson) {
            matchingChat.messages = serverMessages;
            shouldRenderConversation = true;
          }
          state.activeChatId = matchingChat.id;
        }
      }

      saveLocalChats();
      renderChatHistory();
      if (shouldRenderConversation) {
        renderConversation();
      }
    } catch (err) {
      if (err && /sign in/i.test(err.message || "")) {
        stopLiveSync();
      }
    } finally {
      state.syncInFlight = false;
    }
  }

  function startLiveSync() {
    stopLiveSync();
    if (!state.user) return;
    state.syncTimer = setInterval(checkLiveSync, LIVE_SYNC_INTERVAL_MS);
  }

  function stopLiveSync() {
    if (state.syncTimer) {
      clearInterval(state.syncTimer);
      state.syncTimer = null;
    }
  }

  function getActiveChat() {
    return state.chats.find((c) => c.id === state.activeChatId) || null;
  }

  function createNewChat() {
    state.activeChatId = null;
    state.editingChatId = null;
    renderChatHistory();
    renderConversation();
    closeMobileSidebar();
    els.composerInput.focus();
  }

  async function selectChat(chatId) {
    const chat = state.chats.find((c) => c.id === chatId);
    if (!chat) return;
    if (chat.serverId && !chat.loaded) {
      try {
        const detail = await apiJson(`/api/history/${chat.serverId}`);
        chat.messages = (detail.payload && detail.payload.messages) || [];
        chat.loaded = true;
      } catch {
        // ignore
      }
    }
    state.activeChatId = chatId;
    renderChatHistory();
    renderConversation();
    closeMobileSidebar();
  }

  async function renameChat(chatId, newTitle) {
    const trimmed = newTitle.trim();
    const chat = state.chats.find((c) => c.id === chatId);
    state.editingChatId = null;
    if (chat && trimmed) {
      chat.title = trimmed.slice(0, 120);
      saveLocalChats();
      if (chat.serverId && state.user) {
        try {
          const res = await apiJson(`/api/history/${chat.serverId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ title: chat.title }),
          });
          if (typeof res.sync_version === "number") {
            state.syncVersion = res.sync_version;
            broadcastSync(res.sync_version);
          }
        } catch {
          // ignore
        }
      }
    }
    renderChatHistory();
  }

  let pendingDeleteChatId = null;

  function requestDeleteChat(chat) {
    pendingDeleteChatId = chat.id;
    const title = (chat.title || "this chat").trim();
    els.deleteConfirmMessage.textContent = `Are you sure you want to delete "${title}"? This action cannot be undone.`;
    els.deleteConfirmModal.classList.remove("hidden");
  }

  async function deleteChat(chatId) {
    const chat = state.chats.find((c) => c.id === chatId);
    state.chats = state.chats.filter((c) => c.id !== chatId);
    saveLocalChats();
    if (chat && chat.serverId && state.user) {
      try {
        const res = await apiJson(`/api/history/${chat.serverId}`, { method: "DELETE" });
        if (typeof res.sync_version === "number") {
          state.syncVersion = res.sync_version;
          broadcastSync(res.sync_version);
        }
      } catch {
        // ignore
      }
    }
    if (state.activeChatId === chatId) {
      state.activeChatId = null;
      renderConversation();
    }
    renderChatHistory();
  }

  function renderChatHistory() {
    const q = state.searchQuery.toLowerCase().trim();
    const filtered = state.chats.filter((c) => c.title.toLowerCase().includes(q));
    els.chatHistoryList.innerHTML = "";

    if (!filtered.length) {
      const li = document.createElement("li");
      li.className = "chat-history-empty";
      li.textContent = q ? "No matching chats" : "No previous chats yet";
      els.chatHistoryList.appendChild(li);
      return;
    }

    filtered.forEach((chat) => {
      const li = document.createElement("li");
      const isEditing = state.editingChatId === chat.id;
      li.className = `chat-item${chat.id === state.activeChatId ? " active" : ""}${isEditing ? " editing" : ""}`;

      const icon = document.createElement("span");
      icon.className = "chat-item-icon";
      icon.textContent = "💬";
      li.appendChild(icon);

      if (isEditing) {
        const input = document.createElement("input");
        input.type = "text";
        input.className = "chat-item-rename-input";
        input.value = chat.title;
        input.addEventListener("click", (e) => e.stopPropagation());
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            renameChat(chat.id, input.value);
          } else if (e.key === "Escape") {
            state.editingChatId = null;
            renderChatHistory();
          }
        });
        li.appendChild(input);

        const actions = document.createElement("div");
        actions.className = "chat-item-actions";
        const confirmBtn = document.createElement("button");
        confirmBtn.type = "button";
        confirmBtn.className = "chat-action-btn";
        confirmBtn.textContent = "✓";
        confirmBtn.title = "Save title";
        confirmBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          renameChat(chat.id, input.value);
        });
        actions.appendChild(confirmBtn);
        li.appendChild(actions);
        setTimeout(() => input.focus(), 0);
      } else {
        const titleSpan = document.createElement("span");
        titleSpan.className = "chat-item-title";
        titleSpan.textContent = chat.title;
        li.appendChild(titleSpan);

        const actions = document.createElement("div");
        actions.className = "chat-item-actions";

        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "chat-action-btn";
        editBtn.textContent = "✏️";
        editBtn.title = "Rename chat";
        editBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          state.editingChatId = chat.id;
          renderChatHistory();
        });

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "chat-action-btn delete";
        delBtn.textContent = "🗑️";
        delBtn.title = "Delete chat";
        delBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          requestDeleteChat(chat);
        });

        actions.appendChild(editBtn);
        actions.appendChild(delBtn);
        li.appendChild(actions);
      }

      li.addEventListener("click", () => {
        if (state.editingChatId !== chat.id) {
          selectChat(chat.id);
        }
      });

      els.chatHistoryList.appendChild(li);
    });
  }

  // --- Conversation Rendering ---
  function scrollToBottom() {
    els.centerStage.scrollTop = els.centerStage.scrollHeight;
  }

  function renderLiteratureMapHtml(mapData) {
    const clusters = (mapData.clusters || [])
      .map((c) => {
        const items = (mapData.summaries || [])
          .filter((s) => s.cluster_id === c.id)
          .map((s) => `<li><strong>${escapeHtml(s.title)}</strong> (${escapeHtml(s.year || "n.d.")})</li>`)
          .join("");
        return `
          <div class="lit-cluster">
            <h4>${escapeHtml(c.label)}</h4>
            <div style="font-size:12px;color:var(--text-muted)">${escapeHtml(c.theme || "")}</div>
            <ul>${items}</ul>
          </div>
        `;
      })
      .join("");

    const gaps = (mapData.gaps || []).length
      ? `<div class="lit-gaps"><strong>Research Gaps:</strong><ul>${mapData.gaps
          .map((g) => `<li>${escapeHtml(g)}</li>`)
          .join("")}</ul></div>`
      : "";

    return `
      <div class="lit-map-card">
        <span class="lit-map-badge">${escapeHtml(mapData.provider || "Recochat")} Literature Map</span>
        <p>${escapeHtml(mapData.overview || "")}</p>
        <div class="lit-cluster-grid">${clusters}</div>
        ${gaps}
      </div>
    `;
  }

  async function downloadBlobFromPost(endpoint, payload, filename) {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || "Download failed.");
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function createPaperSuggestionsCard(msg) {
    const { topic, papers, sourceCounts = {} } = msg.paperSuggestions;
    if (!Array.isArray(msg.paperSuggestions.selected)) {
      msg.paperSuggestions.selected = papers.slice(0, 5).map((_, i) => i);
    }
    const selectedSet = new Set(msg.paperSuggestions.selected);

    const card = document.createElement("div");
    card.className = "paper-select-card";

    const sourcesText = Object.entries(sourceCounts)
      .filter(([, count]) => count > 0)
      .map(([name, count]) => `${name} (${count})`)
      .join(" · ");

    const header = document.createElement("div");
    header.className = "paper-select-header";
    header.innerHTML = `
      <div class="paper-select-title-wrap">
        <span class="paper-select-title">📚 Suggested Research Papers for "${escapeHtml(topic)}"</span>
        <span class="paper-select-meta">${papers.length} papers found${sourcesText ? ` · ${escapeHtml(sourcesText)}` : ""}. Choose papers below to evaluate as literature material.</span>
      </div>
    `;

    const toolbar = document.createElement("div");
    toolbar.className = "paper-select-toolbar";
    const top5Btn = document.createElement("button");
    top5Btn.type = "button";
    top5Btn.className = "mini-pill-btn";
    top5Btn.textContent = "Top 5";
    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "mini-pill-btn";
    allBtn.textContent = "Select All";
    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "mini-pill-btn";
    clearBtn.textContent = "Clear";
    toolbar.append(top5Btn, allBtn, clearBtn);
    header.appendChild(toolbar);

    const list = document.createElement("div");
    list.className = "paper-select-list";

    const footer = document.createElement("div");
    footer.className = "paper-select-footer";
    const countLabel = document.createElement("span");
    countLabel.className = "paper-select-count";
    const evalBtn = document.createElement("button");
    evalBtn.type = "button";
    evalBtn.className = "pill-btn primary";
    evalBtn.textContent = "✦ Evaluate & Generate Literature Report";
    footer.append(countLabel, evalBtn);

    function syncSelectionUI() {
      msg.paperSuggestions.selected = Array.from(selectedSet).sort((a, b) => a - b);
      countLabel.textContent = `${selectedSet.size} of ${papers.length} paper(s) selected`;
      evalBtn.disabled = selectedSet.size === 0;
      list.querySelectorAll(".paper-select-item").forEach((el, idx) => {
        const checked = selectedSet.has(idx);
        el.classList.toggle("selected", checked);
        const cb = el.querySelector('input[type="checkbox"]');
        if (cb) cb.checked = checked;
      });
      state.papers = papers;
      state.query = topic;
      state.selectedIndices = new Set(selectedSet);
      updateAnalystStats();
    }

    papers.forEach((p, idx) => {
      const item = document.createElement("label");
      item.className = `paper-select-item${selectedSet.has(idx) ? " selected" : ""}`;

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = selectedSet.has(idx);
      cb.addEventListener("change", () => {
        if (cb.checked) selectedSet.add(idx);
        else selectedSet.delete(idx);
        syncSelectionUI();
      });

      const body = document.createElement("div");
      body.className = "paper-select-body";
      const link = p.url || (p.doi ? `https://doi.org/${String(p.doi).replace(/^https?:\/\/doi\.org\//i, "")}` : "");
      const titleHtml = link
        ? `<a href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">${escapeHtml(p.title || "Untitled")}</a>`
        : escapeHtml(p.title || "Untitled");
      const authors = (p.authors || []).slice(0, 3).join(", ") || "Unknown authors";
      const cites = p.cited_by_count ? `<span>· ${escapeHtml(p.cited_by_count)} citations</span>` : "";
      const abstractText = p.abstract ? `<p class="paper-select-abstract">${escapeHtml(p.abstract)}</p>` : "";

      body.innerHTML = `
        <div class="paper-select-item-title">${titleHtml}</div>
        <div class="paper-select-item-meta">
          <span class="source-tag">${escapeHtml(p.source_api || "Scholar")}</span>
          <span>${escapeHtml(authors)}</span>
          <span>· ${escapeHtml(p.year || "n.d.")}</span>
          ${cites}
        </div>
        ${abstractText}
      `;
      item.append(cb, body);
      list.appendChild(item);
    });

    top5Btn.addEventListener("click", () => {
      selectedSet.clear();
      papers.slice(0, 5).forEach((_, i) => selectedSet.add(i));
      syncSelectionUI();
    });
    allBtn.addEventListener("click", () => {
      selectedSet.clear();
      papers.slice(0, 50).forEach((_, i) => selectedSet.add(i));
      syncSelectionUI();
    });
    clearBtn.addEventListener("click", () => {
      selectedSet.clear();
      syncSelectionUI();
    });
    evalBtn.addEventListener("click", async () => {
      const chosen = Array.from(selectedSet)
        .sort((a, b) => a - b)
        .map((i) => papers[i])
        .filter(Boolean);
      if (!chosen.length) return;
      evalBtn.disabled = true;
      evalBtn.textContent = "Evaluating papers...";
      try {
        await evaluateSelectedPapersAsLiterature(topic, chosen);
      } finally {
        evalBtn.disabled = selectedSet.size === 0;
        evalBtn.textContent = "✦ Evaluate & Generate Literature Report";
      }
    });

    syncSelectionUI();
    card.append(header, list, footer);
    return card;
  }

  function createLiteratureReportCard(msg) {
    const { topic, papers, analysis } = msg.litReport;
    const card = document.createElement("div");
    card.className = "lit-report-card";

    const provider = (analysis.provider_status && analysis.provider_status.review_provider) || "Recochat";
    const categories = Array.isArray(analysis.categories) ? analysis.categories : [];
    const comp = analysis.comparative_analysis || {};
    const gaps = Array.isArray(analysis.gaps) ? analysis.gaps : [];
    const recs = Array.isArray(analysis.recommendations) ? analysis.recommendations : [];
    const refs = (analysis.paper_analyses || []).map((pa) => pa.apa7_citation).filter(Boolean);

    const catHtml = categories.length
      ? `<div class="lit-report-section">
          <h4>Thematic Literature Clusters</h4>
          <div class="lit-cluster-grid">
            ${categories
              .map(
                (c) => `
              <div class="lit-cluster">
                <h4>${escapeHtml(c.name || c.label || "Theme")}</h4>
                <div style="font-size:12px;color:var(--text-muted);margin-bottom:4px;">${escapeHtml(c.focus || "")}</div>
                <p style="font-size:12.5px;margin:0;color:var(--text-secondary);">${escapeHtml(c.synthesis || "")}</p>
              </div>`
              )
              .join("")}
          </div>
        </div>`
      : "";

    const compHtml =
      comp.methodology_comparison || (comp.similarities || []).length || (comp.differences || []).length
        ? `<div class="lit-report-section">
            <h4>Comparative Analysis</h4>
            ${comp.methodology_comparison ? `<p>${escapeHtml(comp.methodology_comparison)}</p>` : ""}
            ${(comp.similarities || []).length ? `<p><strong>Similarities:</strong></p><ul>${comp.similarities.map((s) => `<li>${escapeHtml(s)}</li>`).join("")}</ul>` : ""}
            ${(comp.differences || []).length ? `<p style="margin-top:8px;"><strong>Differences:</strong></p><ul>${comp.differences.map((d) => `<li>${escapeHtml(d)}</li>`).join("")}</ul>` : ""}
          </div>`
        : "";

    const gapsHtml = gaps.length
      ? `<div class="lit-report-section">
          <h4>Candidate Research Gaps</h4>
          <ul>${gaps.map((g) => `<li>${escapeHtml(typeof g === "string" ? g : g.gap || "")}</li>`).join("")}</ul>
        </div>`
      : "";

    const recsHtml = recs.length
      ? `<div class="lit-report-section">
          <h4>Future Research Recommendations</h4>
          <ul>${recs.map((r) => `<li>${escapeHtml(r)}</li>`).join("")}</ul>
        </div>`
      : "";

    const refsHtml = refs.length
      ? `<div class="lit-report-section">
          <h4>APA 7 References (${refs.length})</h4>
          ${refs.map((r) => `<div class="apa-ref-item">${escapeHtml(r)}</div>`).join("")}
        </div>`
      : "";

    card.innerHTML = `
      <div class="lit-report-header">
        <span class="lit-map-badge">${escapeHtml(provider)} Literature Review Report · ${papers.length} papers</span>
      </div>
      <h3 style="margin:0 0 8px;font-size:16px;">${escapeHtml(topic)}</h3>
      <p style="margin:0;font-size:14px;line-height:1.6;">${escapeHtml(analysis.overview || "")}</p>
      ${catHtml}
      ${compHtml}
      ${gapsHtml}
      ${recsHtml}
      ${refsHtml}
    `;

    const exportsRow = document.createElement("div");
    exportsRow.className = "lit-report-exports";

    const pdfBtn = document.createElement("button");
    pdfBtn.type = "button";
    pdfBtn.className = "pill-btn primary";
    pdfBtn.textContent = "⬇️ Download Full PDF Report";
    pdfBtn.addEventListener("click", async () => {
      pdfBtn.disabled = true;
      pdfBtn.textContent = "Generating PDF...";
      try {
        await downloadBlobFromPost(
          "/api/report",
          { query: topic, papers, analysis, problem: state.problem, analytics: analysis.analytics || state.analytics },
          `recochat-literature-report.pdf`
        );
      } catch (err) {
        showToast(err.message, true);
      } finally {
        pdfBtn.disabled = false;
        pdfBtn.textContent = "⬇️ Download Full PDF Report";
      }
    });

    const docxBtn = document.createElement("button");
    docxBtn.type = "button";
    docxBtn.className = "pill-btn";
    docxBtn.textContent = "📝 Word (.docx)";
    docxBtn.addEventListener("click", async () => {
      try {
        await downloadBlobFromPost(
          "/api/report/docx",
          { query: topic, papers, analysis, problem: state.problem, analytics: analysis.analytics || state.analytics },
          `recochat-literature-report.docx`
        );
      } catch (err) {
        showToast(err.message, true);
      }
    });

    const csvBtn = document.createElement("button");
    csvBtn.type = "button";
    csvBtn.className = "pill-btn";
    csvBtn.textContent = "📊 CSV";
    csvBtn.addEventListener("click", async () => {
      try {
        await downloadBlobFromPost("/api/report/csv", { papers, analysis }, "recochat-literature-review.csv");
      } catch (err) {
        showToast(err.message, true);
      }
    });

    exportsRow.append(pdfBtn, docxBtn, csvBtn);
    card.appendChild(exportsRow);
    return card;
  }

  function createAssistantMessageEl(msg) {
    const row = document.createElement("div");
    row.className = "msg-row assistant";

    const avatar = document.createElement("div");
    avatar.className = "assistant-avatar";
    avatar.textContent = "✦";

    const body = document.createElement("div");
    body.className = "assistant-body";

    const content = document.createElement("div");
    content.className = "assistant-content";
    if (msg.paperSuggestions) {
      content.appendChild(createPaperSuggestionsCard(msg));
    } else if (msg.litReport) {
      content.appendChild(createLiteratureReportCard(msg));
    } else if (msg.litMap) {
      content.innerHTML = renderLiteratureMapHtml(msg.litMap);
    } else {
      content.innerHTML = formatMarkdown(msg.content);
    }

    const actions = document.createElement("div");
    actions.className = "assistant-actions";

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "msg-action-btn";
    copyBtn.textContent = "Copy";
    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(msg.content || "");
        copyBtn.textContent = "Copied!";
        setTimeout(() => {
          copyBtn.textContent = "Copy";
        }, 1500);
      } catch {
        // ignore
      }
    });

    const dlBtn = document.createElement("button");
    dlBtn.type = "button";
    dlBtn.className = "msg-action-btn";
    dlBtn.textContent = "⬇️ Download as PDF";
    dlBtn.addEventListener("click", async () => {
      const prev = dlBtn.textContent;
      dlBtn.textContent = "Generating PDF...";
      dlBtn.disabled = true;
      try {
        const active = getActiveChat();
        const title = (active && active.title) || "Recochat Response";
        await downloadPdfFromSection(
          "dashboard",
          title,
          { messages: [{ role: "assistant", content: msg.content || "" }] },
          `recochat-report-${Date.now()}.pdf`
        );
      } catch (err) {
        showToast(err.message, true);
      } finally {
        dlBtn.textContent = prev;
        dlBtn.disabled = false;
      }
    });

    actions.appendChild(copyBtn);
    actions.appendChild(dlBtn);
    body.appendChild(content);
    body.appendChild(actions);
    row.appendChild(avatar);
    row.appendChild(body);
    return row;
  }

  function renderConversation() {
    const chat = getActiveChat();
    els.chatMessages.innerHTML = "";
    if (!chat || !chat.messages.length) {
      els.emptyState.classList.remove("hidden");
      return;
    }
    els.emptyState.classList.add("hidden");
    chat.messages.forEach((msg) => {
      if (msg.role === "user") {
        const row = document.createElement("div");
        row.className = "msg-row user";
        const bubble = document.createElement("div");
        bubble.className = "user-bubble";
        bubble.textContent = msg.content;
        row.appendChild(bubble);
        els.chatMessages.appendChild(row);
      } else {
        els.chatMessages.appendChild(createAssistantMessageEl(msg));
      }
    });
    scrollToBottom();
  }

  // --- Attachments ---
  function renderAttachments() {
    els.attachmentChips.innerHTML = "";
    if (!state.attachments.length) {
      els.attachmentChips.classList.add("hidden");
      return;
    }
    els.attachmentChips.classList.remove("hidden");
    state.attachments.forEach((att, idx) => {
      const chip = document.createElement("span");
      chip.className = "attach-chip";
      const label = document.createElement("span");
      label.textContent = `📎 ${att.name}`;
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "attach-chip-remove";
      rm.textContent = "✕";
      rm.title = "Remove attachment";
      rm.addEventListener("click", () => {
        state.attachments.splice(idx, 1);
        renderAttachments();
      });
      chip.appendChild(label);
      chip.appendChild(rm);
      els.attachmentChips.appendChild(chip);
    });
  }

  async function processFiles(fileList) {
    const files = Array.from(fileList || []).slice(0, 15);
    if (!files.length) return;
    showToast(`Processing ${files.length} file(s)...`);

    for (const file of files) {
      const name = file.webkitRelativePath || file.name;
      if (file.name.toLowerCase().endsWith(".pdf")) {
        const fd = new FormData();
        fd.append("file", file);
        try {
          const data = await apiJson("/api/upload-pdf", { method: "POST", body: fd });
          const doc = data.paper || {};
          state.attachments.push({
            name,
            excerpt: (doc.abstract || doc.full_text || "").slice(0, 1500),
          });
          if (doc.title) {
            state.papers.push(doc);
            state.selectedIndices.add(state.papers.length - 1);
          }
        } catch (err) {
          showToast(`Could not parse ${file.name}: ${err.message}`, true);
        }
      } else if (file.size <= 512 * 1024) {
        try {
          const text = await file.text();
          state.attachments.push({ name, excerpt: text.slice(0, 1500) });
        } catch {
          state.attachments.push({ name, excerpt: "" });
        }
      } else {
        state.attachments.push({ name, excerpt: "" });
      }
    }
    showToast("");
    renderAttachments();
    updateAnalystStats();
  }

  // --- Sending Chat & Literature Map ---
  function autoResizeInput() {
    els.composerInput.style.height = "auto";
    els.composerInput.style.height = `${Math.min(els.composerInput.scrollHeight, 180)}px`;
  }

  function ensureActiveChat(firstTitle) {
    let chat = getActiveChat();
    if (!chat) {
      chat = {
        id: `local-${Date.now()}`,
        title: (firstTitle || "New chat").slice(0, 60),
        messages: [],
        loaded: true,
      };
      state.chats.unshift(chat);
      state.activeChatId = chat.id;
    }
    return chat;
  }

  async function sendChatMessage() {
    if (state.isSending) return;
    const rawText = els.composerInput.value.trim();
    if (!rawText && !state.attachments.length) return;

    const attachmentContext = state.attachments.length
      ? `\n\n[Attached files: ${state.attachments
          .map((a) => `${a.name}${a.excerpt ? ` — ${a.excerpt.slice(0, 400)}` : ""}`)
          .join("; ")}]`
      : "";

    const displayContent = rawText || `Uploaded ${state.attachments.map((a) => a.name).join(", ")}`;
    const apiContent = `${rawText}${attachmentContext}`.trim();

    const chat = ensureActiveChat(displayContent);
    chat.messages.push({ role: "user", content: displayContent, apiContent });

    els.composerInput.value = "";
    autoResizeInput();
    state.attachments = [];
    renderAttachments();
    renderChatHistory();
    renderConversation();

    state.isSending = true;
    els.typingIndicator.classList.remove("hidden");
    scrollToBottom();
    showToast("");

    try {
      let recentSlice = chat.messages.slice(-12).map((m) => ({
        role: m.role,
        content: m.apiContent || m.content,
      }));
      while (recentSlice.length && recentSlice[0].role !== "user") {
        recentSlice.shift();
      }
      const memory = {
        topic: state.query || "",
        collectedPapers: state.papers.length,
        selectedPapers: state.selectedIndices.size,
        gapsCount: (state.analysis && state.analysis.research_gaps ? state.analysis.research_gaps.length : 0) || state.litMapGaps.length,
        recentChats: state.chats
          .filter((c) => c.id !== chat.id)
          .slice(0, 5)
          .map((c) => c.title),
      };
      const data = await apiJson("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: recentSlice, memory }),
      });
      chat.messages.push({ role: "assistant", content: data.reply || "No response." });
      incrementDailyUsage();
      saveLocalChats();
      await persistChatToServer(chat);
    } catch (err) {
      chat.messages.push({
        role: "assistant",
        content: `Unable to reach AI provider: ${err.message}`,
      });
      showToast(err.message, true);
    } finally {
      state.isSending = false;
      els.typingIndicator.classList.add("hidden");
      renderChatHistory();
      renderConversation();
    }
  }

  async function evaluateSelectedPapersAsLiterature(topic, selectedPapers) {
    if (state.isSending) return;
    const chat = ensureActiveChat(`Papers: ${topic}`);
    chat.messages.push({
      role: "user",
      content: `Evaluate ${selectedPapers.length} selected paper(s) as literature material for "${topic}"`,
    });
    renderChatHistory();
    renderConversation();

    state.isSending = true;
    els.typingIndicator.classList.remove("hidden");
    scrollToBottom();
    showToast(`Evaluating ${selectedPapers.length} selected paper(s) and generating literature report...`);

    try {
      const data = await apiJson("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: topic,
          papers: selectedPapers,
          problem: state.problem,
        }),
      });
      const analysis = data.analysis || {};
      const plainSummary = [
        `Literature Review Report: ${topic}`,
        `Selected papers: ${selectedPapers.length}`,
        analysis.overview || "",
        ...(analysis.gaps || []).length
          ? ["Candidate Research Gaps:", ...analysis.gaps.map((g) => `- ${g}`)]
          : [],
      ].join("\n\n");

      chat.messages.push({
        role: "assistant",
        content: plainSummary,
        litReport: { topic, papers: selectedPapers, analysis },
      });

      state.analysis = analysis;
      state.litMapGaps = analysis.gaps || [];
      state.analytics = analysis.analytics || state.analytics;
      updateAnalystStats();
      incrementDailyUsage();
      saveLocalChats();
      await persistChatToServer(chat);
      showToast("");
    } catch (err) {
      chat.messages.push({
        role: "assistant",
        content: `Could not evaluate selected papers: ${err.message}`,
      });
      showToast(err.message, true);
    } finally {
      state.isSending = false;
      els.typingIndicator.classList.add("hidden");
      renderChatHistory();
      renderConversation();
    }
  }

  async function runDiscoverPapersFromComposer() {
    const topic = els.composerInput.value.trim();
    if (!topic) {
      openAnalystModal("discovery");
      return;
    }

    const chat = ensureActiveChat(`Papers: ${topic}`);
    chat.messages.push({ role: "user", content: `Discover papers: ${topic}` });
    els.composerInput.value = "";
    autoResizeInput();
    renderChatHistory();
    renderConversation();

    state.isSending = true;
    els.typingIndicator.classList.remove("hidden");
    scrollToBottom();
    showToast("Searching OpenAlex, Crossref, Semantic Scholar & arXiv for paper suggestions...");

    try {
      const data = await apiJson(
        `/api/collect?q=${encodeURIComponent(topic)}&sources=openalex,crossref,semanticscholar,arxiv`
      );
      const foundPapers = (data.papers || []).slice(0, 25);
      if (!foundPapers.length) {
        chat.messages.push({
          role: "assistant",
          content: `No research papers found for "${topic}". Try broadening your keywords.`,
        });
        showToast("");
        return;
      }

      const plainText = [
        `Suggested Research Papers for "${topic}" (${foundPapers.length} found):`,
        ...foundPapers.map((p, i) => `${i + 1}. ${p.title || "Untitled"} (${p.year || "n.d."})`),
      ].join("\n");

      chat.messages.push({
        role: "assistant",
        content: plainText,
        paperSuggestions: {
          topic,
          papers: foundPapers,
          selected: foundPapers.slice(0, 5).map((_, i) => i),
          sourceCounts: data.source_counts || {},
        },
      });

      state.papers = foundPapers;
      state.query = topic;
      state.selectedIndices = new Set(foundPapers.slice(0, 5).map((_, i) => i));
      state.analytics = data.analytics || state.analytics;
      updateAnalystStats();
      incrementDailyUsage();
      saveLocalChats();
      await persistChatToServer(chat);
      showToast("");
    } catch (err) {
      chat.messages.push({
        role: "assistant",
        content: `Could not discover papers: ${err.message}`,
      });
      showToast(err.message, true);
    } finally {
      state.isSending = false;
      els.typingIndicator.classList.add("hidden");
      renderChatHistory();
      renderConversation();
    }
  }

  // --- Modals ---
  function closeModal(id) {
    $(id).classList.add("hidden");
  }

  function openAnalystModal(tabName = "dashboard") {
    els.analystModal.classList.remove("hidden");
    switchAnalystTab(tabName);
    updateAnalystStats();
  }

  function switchAnalystTab(tabName) {
    document.querySelectorAll(".analyst-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === tabName);
    });
    document.querySelectorAll(".analyst-panel").forEach((panel) => {
      panel.classList.toggle("active", panel.id === `tab-${tabName}`);
    });
  }

  function updateAnalystStats() {
    const collected = state.papers.length;
    const selected = state.selectedIndices.size;
    const gaps = (state.analysis && state.analysis.research_gaps ? state.analysis.research_gaps.length : 0) || state.litMapGaps.length;
    els.dashCollectedCount.textContent = String(collected);
    els.dashSelectedCount.textContent = String(selected);
    els.dashGapsCount.textContent = String(gaps);
    els.analystStatusPill.textContent = `${collected} papers · ${selected} selected`;
    if (els.copyReportBtn) {
      els.copyReportBtn.classList.toggle("hidden", collected === 0 && !state.analysis && !state.problem);
    }
  }

  function getSelectedPapers() {
    return Array.from(state.selectedIndices)
      .map((i) => state.papers[i])
      .filter(Boolean);
  }

  // --- Analyst Actions ---
  function renderBarGraph(title, items, color = "var(--accent)") {
    if (!Array.isArray(items) || !items.length) return "";
    const maxVal = Math.max(...items.map((x) => Number(x.count) || 0), 1);
    const rows = items
      .slice(0, 10)
      .map((item) => {
        const val = Number(item.count) || 0;
        const pct = Math.round((val / maxVal) * 100);
        return `
          <div class="bar-chart-row">
            <span class="bar-chart-label wide">${escapeHtml(item.label || "N/A")}</span>
            <div class="bar-chart-track"><div class="bar-chart-fill" style="width:${pct}%;background:${color}"></div></div>
            <span class="bar-chart-val">${val}</span>
          </div>
        `;
      })
      .join("");
    return `<div class="graph-block"><h4>${escapeHtml(title)}</h4>${rows}</div>`;
  }

  async function runObjectives() {
    const topic = els.analystTopicInput.value.trim() || state.query;
    if (!topic) {
      els.objectivesOutput.innerHTML = `<p style="color:var(--danger)">Enter a research topic first.</p>`;
      return;
    }
    state.query = topic;
    els.objectivesOutput.innerHTML = `<p class="muted-placeholder">Generating problem statement and objectives...</p>`;
    try {
      const data = await apiJson("/api/problem", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic }),
      });
      state.problem = data.problem || {};
      const p = state.problem;
      const problemText = p.research_problem || p.problem_statement || "Not reported";
      const objs = p.secondary_objectives || p.objectives || [];
      const rqs = p.research_questions || [];
      const keywords = Array.isArray(p.keywords) ? p.keywords : [];
      els.objectivesOutput.innerHTML = `
        <div class="graph-block">
          <h4>Topic Framing Diagram</h4>
          <div class="workflow-diagram-steps">
            <span class="wf-node">${escapeHtml(p.domain || "Research Domain")}</span>
            <span class="wf-arrow">→</span>
            <span class="wf-node">${escapeHtml(topic.slice(0, 32))}</span>
            <span class="wf-arrow">→</span>
            <span class="wf-node accent">${rqs.length} Research Questions</span>
          </div>
        </div>
        <h4>Academic Domain</h4>
        <p>${escapeHtml(p.domain || "Interdisciplinary Research")}</p>
        <h4>Research Problem Statement</h4>
        <p>${escapeHtml(problemText)}</p>
        ${keywords.length ? `<h4>Keywords</h4><p>${keywords.map((k) => `<span class="source-tag">${escapeHtml(k)}</span>`).join(" ")}</p>` : ""}
        ${p.scope ? `<h4>Scope</h4><p>${escapeHtml(p.scope)}</p>` : ""}
        <h4>Primary Objective</h4>
        <p>${escapeHtml(p.primary_objective || "Not reported")}</p>
        ${objs.length ? `<h4>Secondary Objectives</h4><ul>${objs.map((o) => `<li>${escapeHtml(o)}</li>`).join("")}</ul>` : ""}
        ${rqs.length ? `<h4>Target Research Questions</h4><ul>${rqs.map((q) => `<li>${escapeHtml(q)}</li>`).join("")}</ul>` : ""}
      `;
      if (els.copyTopicBtn) els.copyTopicBtn.classList.remove("hidden");
    } catch (err) {
      els.objectivesOutput.innerHTML = `<p style="color:var(--danger)">${escapeHtml(err.message)}</p>`;
    }
  }

  async function runDiscovery() {
    const q = els.discoveryQueryInput.value.trim() || state.query;
    if (!q) {
      els.discoveryList.innerHTML = `<p style="color:var(--danger)">Enter a search query first.</p>`;
      return;
    }
    state.query = q;
    els.discoveryList.innerHTML = `<p class="muted-placeholder">Searching scholarly databases...</p>`;
    try {
      const data = await apiJson(`/api/collect?q=${encodeURIComponent(q)}&limit=25`);
      state.papers = data.papers || [];
      state.selectedIndices = new Set(state.papers.slice(0, 10).map((_, i) => i));
      state.analytics = data.analytics || state.analytics;
      renderDiscoveryList();
      updateAnalystStats();
    } catch (err) {
      els.discoveryList.innerHTML = `<p style="color:var(--danger)">${escapeHtml(err.message)}</p>`;
    }
  }

  function renderDiscoveryList() {
    if (!state.papers.length) {
      if (els.discoveryChartBox) els.discoveryChartBox.classList.add("hidden");
      if (els.copyDiscoveryBtn) els.copyDiscoveryBtn.classList.add("hidden");
      els.discoveryList.innerHTML = `<p class="muted-placeholder">No papers found.</p>`;
      return;
    }
    if (els.copyDiscoveryBtn) els.copyDiscoveryBtn.classList.remove("hidden");
    if (els.discoveryChartBox) {
      const srcCounts = {};
      state.papers.forEach((p) => {
        const src = p.source_api || "Scholar";
        srcCounts[src] = (srcCounts[src] || 0) + 1;
      });
      const srcItems = Object.entries(srcCounts).map(([label, count]) => ({ label, count }));
      els.discoveryChartBox.innerHTML = renderBarGraph(`Discovered Corpus by Source (${state.papers.length} papers)`, srcItems, "#1a73e8");
      els.discoveryChartBox.classList.remove("hidden");
    }
    els.discoveryList.innerHTML = "";
    state.papers.forEach((paper, idx) => {
      const row = document.createElement("label");
      row.className = "paper-row";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = state.selectedIndices.has(idx);
      cb.addEventListener("change", () => {
        if (cb.checked) state.selectedIndices.add(idx);
        else state.selectedIndices.delete(idx);
        updateAnalystStats();
      });
      const info = document.createElement("div");
      info.innerHTML = `
        <div class="paper-row-title">[${idx + 1}] ${escapeHtml(paper.title || "Untitled")}</div>
        <div class="paper-row-meta">${escapeHtml((paper.authors || []).slice(0, 3).join(", ") || "Unknown authors")} · ${escapeHtml(paper.year || "n.d.")} · ${escapeHtml(paper.source_api || "Scholar")} · ${paper.cited_by_count || 0} citations</div>
      `;
      row.appendChild(cb);
      row.appendChild(info);
      els.discoveryList.appendChild(row);
    });
  }

  function renderGapsFromAnalysis(a) {
    const candidateGaps = Array.isArray(a.candidate_gaps) ? a.candidate_gaps : [];
    const plainGaps = Array.isArray(a.gaps) ? a.gaps : [];
    const fallbackGaps = Array.isArray(a.research_gaps) ? a.research_gaps : [];

    if (candidateGaps.length) {
      const gapBars = candidateGaps.slice(0, 8).map((g, i) => ({
        label: `Gap ${i + 1}`,
        count: Math.max(1, (g.supporting_references && g.supporting_references.length) || (candidateGaps.length - i)),
      }));
      els.gapsOutput.innerHTML = `
        ${renderBarGraph("Candidate Research Gap Evidence Strength", gapBars, "#0d8a6a")}
        <h4>Candidate Research Gaps (${candidateGaps.length})</h4>
        <div class="gap-cards-list">
          ${candidateGaps
            .map(
              (g, i) => `
              <div class="gap-card">
                <strong>${i + 1}. ${escapeHtml(g.gap || "Candidate gap")}</strong>
                ${g.evidence_basis ? `<p><b>Evidence basis:</b> ${escapeHtml(g.evidence_basis)}</p>` : ""}
                ${g.uncertainty_note ? `<p class="muted-placeholder"><b>Note:</b> ${escapeHtml(g.uncertainty_note)}</p>` : ""}
              </div>`
            )
            .join("")}
        </div>
      `;
      if (els.copyGapsBtn) els.copyGapsBtn.classList.remove("hidden");
      return;
    }

    const list = plainGaps.length ? plainGaps : fallbackGaps;
    els.gapsOutput.innerHTML = list.length
      ? `<h4>Candidate Research Gaps</h4><ul>${list.map((g) => `<li>${escapeHtml(typeof g === "string" ? g : g.gap || JSON.stringify(g))}</li>`).join("")}</ul>`
      : `<p class="muted-placeholder">No specific gaps returned.</p>`;
    if (els.copyGapsBtn) els.copyGapsBtn.classList.toggle("hidden", !list.length);
  }

  async function runCompare() {
    const selected = getSelectedPapers();
    if (!selected.length) {
      els.compareOutput.innerHTML = `<p style="color:var(--danger)">Select at least 1 paper in Paper Discovery first.</p>`;
      return;
    }
    els.compareOutput.innerHTML = `<p class="muted-placeholder">Running comparative synthesis across ${selected.length} papers...</p>`;
    try {
      const data = await apiJson("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: state.query || "Literature Synthesis",
          papers: selected,
          problem: state.problem,
        }),
      });
      state.analysis = data.analysis || {};
      const a = state.analysis;
      const cats = a.categories || a.themes || [];
      const comp = a.comparative_analysis || {};
      const reviewRows = a.literature_review_table || [];
      const catBars = cats.map((c) => ({
        label: (c.name || c.theme || "Theme").slice(0, 22),
        count: (c.paper_titles && c.paper_titles.length) || 1,
      }));

      els.compareOutput.innerHTML = `
        <h4>Synthesis Overview</h4>
        <p>${escapeHtml(a.overview || "Not reported")}</p>
        ${renderBarGraph("Thematic Cluster Coverage (Papers per Theme)", catBars, "#10a37f")}
        ${comp.methodology_comparison ? `<h4>Methodology Comparison</h4><p>${escapeHtml(comp.methodology_comparison)}</p>` : ""}
        ${comp.dataset_comparison ? `<h4>Dataset Comparison</h4><p>${escapeHtml(comp.dataset_comparison)}</p>` : ""}
        ${cats.length ? `<h4>Thematic Clusters (${cats.length})</h4><ul>${cats.map((t) => `<li><strong>${escapeHtml(t.name || t.theme || "")}</strong>: ${escapeHtml(t.synthesis || t.summary || t.focus || "")}</li>`).join("")}</ul>` : ""}
        ${reviewRows.length ? `
          <h4>Comparative Matrix (${reviewRows.length} works)</h4>
          <div class="table-scroll-wrap">
            <table class="compare-table">
              <thead><tr><th>#</th><th>Title (Year)</th><th>Methodology</th><th>Algorithms / Datasets</th><th>Limitations</th></tr></thead>
              <tbody>
                ${reviewRows.slice(0, 25).map((r) => `
                  <tr>
                    <td>${escapeHtml(r.reference_number || "")}</td>
                    <td>${escapeHtml(r.title || "")} (${escapeHtml(r.year || "n.d.")})</td>
                    <td>${escapeHtml(r.methodology || "Not reported")}</td>
                    <td>${escapeHtml(`${r.algorithms || "Not reported"} / ${r.datasets || "Not reported"}`)}</td>
                    <td>${escapeHtml(r.limitations || "Not reported")}</td>
                  </tr>`).join("")}
              </tbody>
            </table>
          </div>` : ""}
      `;
      renderGapsFromAnalysis(a);
      if (els.copyComparativeBtn) els.copyComparativeBtn.classList.remove("hidden");
      updateAnalystStats();
    } catch (err) {
      els.compareOutput.innerHTML = `<p style="color:var(--danger)">${escapeHtml(err.message)}</p>`;
    }
  }

  async function runAnalytics() {
    if (!state.papers.length) {
      els.analyticsChartBox.innerHTML = `<p style="color:var(--danger)">Collect papers first to compute analytics.</p>`;
      return;
    }
    try {
      const data = await apiJson("/api/analytics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          papers: state.papers,
          paper_analyses: state.analysis && state.analysis.paper_analyses,
        }),
      });
      state.analytics = data.analytics || {};
      const stats = state.analytics.descriptive_stats || {};
      const yearItems = state.analytics.year_distribution || [];
      const methodItems = state.analytics.methodology_distribution || [];
      const domainItems = state.analytics.domain_distribution || [];
      const algoItems = state.analytics.algorithm_distribution || [];

      const summaryHtml = `
        <div class="dash-cards" style="margin-bottom:14px;">
          <div class="dash-stat-card"><span>Total Corpus</span><strong>${stats.total_papers ?? state.papers.length}</strong></div>
          <div class="dash-stat-card"><span>Total Citations</span><strong>${stats.total_citations ?? 0}</strong></div>
          <div class="dash-stat-card"><span>Mean Citations</span><strong>${stats.mean_citations ?? 0}</strong></div>
        </div>
      `;

      const graphsHtml = [
        renderBarGraph("Publication Volume by Year", yearItems, "#10a37f"),
        renderBarGraph("Methodology Distribution", methodItems, "#1a73e8"),
        renderBarGraph("Domain / Venue Distribution", domainItems, "#0d8a6a"),
        renderBarGraph("Algorithm / Technique Frequency", algoItems, "#6366f1"),
      ]
        .filter(Boolean)
        .join("");

      els.analyticsChartBox.innerHTML = summaryHtml + (graphsHtml || `<p class="muted-placeholder">No distribution data available.</p>`);
      if (els.copyAnalyticsBtn) els.copyAnalyticsBtn.classList.remove("hidden");
    } catch (err) {
      els.analyticsChartBox.innerHTML = `<p style="color:var(--danger)">${escapeHtml(err.message)}</p>`;
    }
  }

  async function exportSectionPdf(sectionKey, filename, statusEl = null) {
    const targetStatus = statusEl || els.reportStatus;
    if (targetStatus) {
      targetStatus.textContent = `Generating ${filename}...`;
      targetStatus.classList.remove("error", "hidden");
    }
    try {
      const active = getActiveChat();
      const payloadBySection = {
        dashboard: {
          messages:
            active && active.messages.length
              ? active.messages.map((m) => ({ role: m.role, content: m.content }))
              : [{ role: "assistant", content: (state.analysis && state.analysis.overview) || "Recochat Research Session" }],
        },
        topic: { problem: state.problem || { research_problem: state.query || "Topic not yet framed." } },
        discovery: { papers: state.papers },
        comparative: { analysis: state.analysis || { overview: "Run Comparative Analysis first." } },
        gaps: { analysis: state.analysis || { candidate_gaps: [] } },
        analytics: { analytics: state.analytics || {} },
      };
      await downloadPdfFromSection(
        sectionKey,
        state.query || (active && active.title) || "Recochat Research",
        payloadBySection[sectionKey] || {},
        filename
      );
      if (targetStatus) targetStatus.textContent = `Downloaded ${filename}`;
      showToast(`Downloaded ${filename}`);
    } catch (err) {
      if (targetStatus) {
        targetStatus.textContent = err.message;
        targetStatus.classList.add("error");
      }
      showToast(err.message, true);
    }
  }

  async function exportReport(endpoint, filename, extraBody = {}) {
    const selected = getSelectedPapers();
    if (!selected.length) {
      els.reportStatus.textContent = "Select papers in Paper Discovery first.";
      els.reportStatus.classList.add("error");
      els.reportStatus.classList.remove("hidden");
      showToast("Select papers in Paper Discovery first.", true);
      return;
    }
    const topicQuery = state.query || (selected[0] && selected[0].title) || "Recochat Research";
    els.reportStatus.classList.remove("error", "hidden");
    try {
      if (!state.problem) {
        els.reportStatus.textContent = "Step 1/4: Framing Topic & Objectives...";
        showToast("Collecting Topic & Objectives for report...");
        try {
          const probData = await apiJson("/api/problem", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ topic: topicQuery }),
          });
          if (probData && probData.problem) state.problem = probData.problem;
        } catch {
          // backend fallback will still frame topic if AI is unavailable
        }
      }

      if (!state.analysis || !state.analysis.paper_analyses) {
        els.reportStatus.textContent = "Step 2/4: Running Comparative Analysis & Research Gaps...";
        showToast("Collecting Comparative Analysis & Gaps for report...");
        try {
          const anData = await apiJson("/api/analyze", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              query: topicQuery,
              papers: selected,
              problem: state.problem,
            }),
          });
          if (anData && anData.analysis) {
            state.analysis = anData.analysis;
            renderGapsFromAnalysis(state.analysis);
            updateAnalystStats();
          }
        } catch {
          // proceed with existing analysis or overview fallback
        }
      }

      if (!state.analytics) {
        els.reportStatus.textContent = "Step 3/4: Computing Research Analytics & Charts...";
        showToast("Collecting Statistical Analytics & Charts...");
        try {
          const stData = await apiJson("/api/analytics", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              papers: state.papers.length ? state.papers : selected,
              paper_analyses: state.analysis && state.analysis.paper_analyses,
            }),
          });
          if (stData && stData.analytics) state.analytics = stData.analytics;
        } catch {
          // backend will compute analytics automatically
        }
      }

      els.reportStatus.textContent = `Step 4/4: Building ${filename}...`;
      showToast(`Building ${filename}...`);
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: topicQuery,
          papers: selected,
          analysis: state.analysis || { overview: `Systematic literature synthesis on ${topicQuery}.` },
          problem: state.problem,
          analytics: state.analytics,
          ...extraBody,
        }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Export failed.");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      els.reportStatus.textContent = `Downloaded ${filename}`;
      showToast(`Downloaded ${filename}`);
    } catch (err) {
      els.reportStatus.textContent = err.message;
      els.reportStatus.classList.add("error");
      showToast(err.message, true);
    }
  }

  // --- Mobile Sidebar ---
  function closeMobileSidebar() {
    els.appShell.classList.remove("mobile-sidebar-open");
  }

  function handleSidebarCollapse() {
    if (window.innerWidth <= 768) {
      closeMobileSidebar();
    } else {
      els.appShell.classList.add("sidebar-collapsed");
    }
  }

  function handleSidebarReopen() {
    if (window.innerWidth <= 768) {
      els.appShell.classList.add("mobile-sidebar-open");
    } else {
      els.appShell.classList.remove("sidebar-collapsed");
    }
  }

  // --- Event Bindings ---
  function bindEvents() {
    els.themeToggleBtn.addEventListener("click", toggleTheme);
    els.sidebarCollapseBtn.addEventListener("click", handleSidebarCollapse);
    els.sidebarReopenBtn.addEventListener("click", handleSidebarReopen);
    els.sidebarBackdrop.addEventListener("click", closeMobileSidebar);
    els.newChatBtn.addEventListener("click", createNewChat);

    els.chatSearchInput.addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      renderChatHistory();
    });

    // Auth triggers
    function requestLogout() {
      if (els.logoutConfirmModal) {
        els.logoutConfirmModal.classList.remove("hidden");
      } else {
        handleLogout();
      }
    }

    els.topbarLoginBtn.addEventListener("click", () => openAuthModal("login"));
    els.topbarSignupBtn.addEventListener("click", () => openAuthModal("signup"));
    els.topbarLogoutBtn.addEventListener("click", requestLogout);
    els.footerAuthBtn.addEventListener("click", () => {
      if (state.user) requestLogout();
      else openAuthModal("login");
    });
    els.authSwitchBtn.addEventListener("click", () => {
      openAuthModal(state.authMode === "login" ? "signup" : "login");
    });
    els.authForm.addEventListener("submit", handleAuthSubmit);

    // Settings modal
    els.settingsBtn.addEventListener("click", () => {
      renderUsage();
      els.settingsModal.classList.remove("hidden");
    });
    els.feedbackSendBtn.addEventListener("click", async () => {
      const msg = els.feedbackInput.value.trim();
      if (!msg) return;
      els.feedbackSendBtn.disabled = true;
      els.feedbackStatus.classList.remove("error");
      try {
        await apiJson("/api/feedback", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: msg }),
        });
        els.feedbackInput.value = "";
        els.feedbackStatus.textContent = "Thank you for your feedback!";
        els.feedbackStatus.classList.remove("hidden");
      } catch (err) {
        els.feedbackStatus.textContent = err.message || "Could not send feedback.";
        els.feedbackStatus.classList.add("error");
        els.feedbackStatus.classList.remove("hidden");
      } finally {
        els.feedbackSendBtn.disabled = false;
      }
    });

    let adminViewTab = "activities";

    async function loadAdminOverview(filterUserId = null) {
      els.adminPanelDetails.innerHTML = `<div class="muted-placeholder">Loading dashboard...</div>`;
      try {
        const qs = filterUserId ? `?user_id=${encodeURIComponent(filterUserId)}` : "";
        const data = await apiJson(`/api/admin/overview${qs}`);
        const s = data.stats || {};
        const activeFilter = data.filter_user_id || null;

        const usersChips = (data.users || [])
          .map((u) => {
            const isSelected = activeFilter === u.id;
            return `<button type="button" class="mini-pill-btn admin-user-filter ${isSelected ? "active" : ""}" data-admin-user-id="${u.id}">` +
              `${escapeHtml(u.username || u.name || "User")} (${u.chat_count || 0})` +
              `</button>`;
          })
          .join("");

        const activitiesHtml = (data.activities || []).length
          ? (data.activities || [])
              .map(
                (a) =>
                  `<div class="admin-activity-row">` +
                  `<div class="admin-activity-top">` +
                  `<span class="source-tag">${escapeHtml(a.action || "event")}</span>` +
                  `<strong>${escapeHtml(a.actor || "Guest")}</strong>` +
                  `<span class="admin-activity-time">${escapeHtml(a.created_at || "")}</span>` +
                  `</div>` +
                  (a.details ? `<div class="admin-activity-details">${escapeHtml(a.details)}</div>` : "") +
                  `</div>`
              )
              .join("")
          : `<div class="muted-placeholder">No recorded activities yet.</div>`;

        const feedbackHtml = (data.feedback || []).length
          ? (data.feedback || [])
              .map(
                (f) =>
                  `<div class="admin-activity-row">` +
                  `<div class="admin-activity-top">` +
                  `<span class="source-tag">feedback</span>` +
                  `<strong>${escapeHtml(f.sender_name || "Guest")}</strong>` +
                  (f.sender_email ? `<span class="muted-placeholder">(${escapeHtml(f.sender_email)})</span>` : "") +
                  `<span class="admin-activity-time">${escapeHtml(f.created_at || "")}</span>` +
                  `</div>` +
                  `<div class="admin-activity-details">${escapeHtml(f.message || "")}</div>` +
                  `</div>`
              )
              .join("")
          : `<div class="muted-placeholder">No feedback received yet.</div>`;

        els.adminPanelDetails.innerHTML =
          `<div class="admin-dash-grid">` +
          `<div class="admin-dash-card"><span>Total Users</span><strong>${s.users ?? 0}</strong></div>` +
          `<div class="admin-dash-card"><span>Saved Chats</span><strong>${s.chats ?? 0}</strong></div>` +
          `<div class="admin-dash-card"><span>Activities</span><strong>${s.activities ?? 0}</strong></div>` +
          `<div class="admin-dash-card"><span>Feedback Received</span><strong>${s.feedback ?? 0}</strong></div>` +
          `</div>` +
          `<div class="admin-stats-bar">` +
          `<span>DB: <code>${escapeHtml(s.database || "Recochat.db")}</code></span>` +
          `<button type="button" class="mini-pill-btn" id="admin-refresh-btn">↻ Refresh</button>` +
          `</div>` +
          `<div class="admin-users-filter-row">` +
          `<button type="button" class="mini-pill-btn admin-view-tab ${adminViewTab === "activities" ? "active" : ""}" data-admin-tab="activities">User Activities (${s.activities ?? 0})</button>` +
          `<button type="button" class="mini-pill-btn admin-view-tab ${adminViewTab === "feedback" ? "active" : ""}" data-admin-tab="feedback">Feedback Received (${s.feedback ?? 0})</button>` +
          `</div>` +
          (adminViewTab === "activities"
            ? `<div class="admin-users-filter-row">` +
              `<button type="button" class="mini-pill-btn admin-user-filter ${!activeFilter ? "active" : ""}" data-admin-user-id="">All Users</button>` +
              usersChips +
              `</div>` +
              `<div class="admin-activities-list">${activitiesHtml}</div>`
            : `<div class="admin-activities-list">${feedbackHtml}</div>`);

        const refreshBtn = document.getElementById("admin-refresh-btn");
        if (refreshBtn) {
          refreshBtn.addEventListener("click", () => loadAdminOverview(activeFilter));
        }
        els.adminPanelDetails.querySelectorAll(".admin-view-tab").forEach((btn) => {
          btn.addEventListener("click", () => {
            adminViewTab = btn.dataset.adminTab || "activities";
            loadAdminOverview(activeFilter);
          });
        });
        els.adminPanelDetails.querySelectorAll(".admin-user-filter").forEach((btn) => {
          btn.addEventListener("click", () => {
            const uid = btn.dataset.adminUserId ? Number(btn.dataset.adminUserId) : null;
            loadAdminOverview(uid);
          });
        });
      } catch (err) {
        els.adminPanelDetails.textContent = err.message || "Failed to load admin dashboard.";
      }
    }

    function openAdminDashboard() {
      closeModal("settings-modal");
      els.adminModal.classList.remove("hidden");
      loadAdminOverview();
    }

    els.adminPanelBtn.addEventListener("click", openAdminDashboard);
    if (els.topbarAdminBtn) {
      els.topbarAdminBtn.addEventListener("click", openAdminDashboard);
    }

    // Analyst modal
    els.analystOpenBtn.addEventListener("click", () => openAnalystModal("dashboard"));
    document.querySelectorAll(".analyst-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchAnalystTab(btn.dataset.tab));
    });
    document.querySelectorAll("[data-jump-tab]").forEach((btn) => {
      btn.addEventListener("click", () => switchAnalystTab(btn.dataset.jumpTab));
    });
    els.runObjectivesBtn.addEventListener("click", runObjectives);
    els.runDiscoveryBtn.addEventListener("click", runDiscovery);
    els.selectTopPapersBtn.addEventListener("click", () => {
      state.selectedIndices = new Set(state.papers.slice(0, 10).map((_, i) => i));
      renderDiscoveryList();
      updateAnalystStats();
    });
    els.runCompareBtn.addEventListener("click", runCompare);
    els.runAnalyticsBtn.addEventListener("click", runAnalytics);
    if (els.dlDashboardPdfBtn) els.dlDashboardPdfBtn.addEventListener("click", () => exportSectionPdf("dashboard", "recochat-dashboard.pdf"));
    if (els.dlOverallDashBtn) els.dlOverallDashBtn.addEventListener("click", () => exportReport("/api/report", "recochat-research-paper.pdf", { target_pages: 35 }));
    if (els.dlTopicPdfBtn) els.dlTopicPdfBtn.addEventListener("click", () => exportSectionPdf("topic", "recochat-topic-objectives.pdf"));
    if (els.dlDiscoveryPdfBtn) els.dlDiscoveryPdfBtn.addEventListener("click", () => exportSectionPdf("discovery", "recochat-paper-discovery.pdf"));
    if (els.dlComparativePdfBtn) els.dlComparativePdfBtn.addEventListener("click", () => exportSectionPdf("comparative", "recochat-comparative-analysis.pdf"));
    if (els.dlGapsPdfBtn) els.dlGapsPdfBtn.addEventListener("click", () => exportSectionPdf("gaps", "recochat-research-gaps.pdf"));
    if (els.dlAnalyticsPdfBtn) els.dlAnalyticsPdfBtn.addEventListener("click", () => exportSectionPdf("analytics", "recochat-research-analytics.pdf"));

    async function copySectionText(btn, getTextFn, label) {
      const text = (getTextFn() || "").trim();
      if (!text) {
        showToast(`No ${label} data to copy yet.`, true);
        return;
      }
      try {
        await navigator.clipboard.writeText(text);
        const orig = btn.textContent;
        btn.textContent = "✓ Copied!";
        showToast(`${label} copied to clipboard.`);
        setTimeout(() => {
          btn.textContent = orig;
        }, 1600);
      } catch {
        showToast("Clipboard permission denied.", true);
      }
    }

    if (els.copyTopicBtn) {
      els.copyTopicBtn.addEventListener("click", () =>
        copySectionText(els.copyTopicBtn, () => els.objectivesOutput.innerText, "Topic & Objectives")
      );
    }
    if (els.copyDiscoveryBtn) {
      els.copyDiscoveryBtn.addEventListener("click", () =>
        copySectionText(
          els.copyDiscoveryBtn,
          () =>
            state.papers
              .map(
                (p, i) =>
                  `[${i + 1}] ${p.title || "Untitled"} (${p.year || "n.d."}) — ${(p.authors || []).slice(0, 3).join(", ")} | ${p.doi || p.url || ""}`
              )
              .join("\n"),
          "Paper Discovery"
        )
      );
    }
    if (els.copyComparativeBtn) {
      els.copyComparativeBtn.addEventListener("click", () =>
        copySectionText(els.copyComparativeBtn, () => els.compareOutput.innerText, "Comparative Analysis")
      );
    }
    if (els.copyGapsBtn) {
      els.copyGapsBtn.addEventListener("click", () =>
        copySectionText(els.copyGapsBtn, () => els.gapsOutput.innerText, "Research Gaps")
      );
    }
    if (els.copyAnalyticsBtn) {
      els.copyAnalyticsBtn.addEventListener("click", () =>
        copySectionText(els.copyAnalyticsBtn, () => els.analyticsChartBox.innerText, "Research Analytics")
      );
    }
    if (els.copyReportBtn) {
      els.copyReportBtn.addEventListener("click", () =>
        copySectionText(
          els.copyReportBtn,
          () => {
            const parts = [`Research Topic: ${state.query || "Recochat Research"}`];
            if (state.problem) {
              parts.push(`\n## Topic & Objectives\n${state.problem.research_problem || ""}\nPrimary Objective: ${state.problem.primary_objective || ""}`);
            }
            if (state.analysis) {
              parts.push(`\n## Comparative Analysis\n${state.analysis.overview || ""}`);
              const gaps = (state.analysis.candidate_gaps || []).map((g, i) => `${i + 1}. ${g.gap || g}`).join("\n");
              if (gaps) parts.push(`\n## Candidate Research Gaps\n${gaps}`);
            }
            const selected = getSelectedPapers();
            if (selected.length) {
              parts.push(
                `\n## References (${selected.length})\n` +
                  selected.map((p, i) => `[${i + 1}] ${(p.authors || []).join(", ")} (${p.year || "n.d."}). ${p.title || "Untitled"}. ${p.doi || p.url || ""}`).join("\n")
              );
            }
            return parts.join("\n");
          },
          "Report"
        )
      );
    }

    els.exportPdfBtn.addEventListener("click", () => exportReport("/api/report", "recochat-research-paper.pdf", { target_pages: 35 }));
    els.exportDocxBtn.addEventListener("click", () => exportReport("/api/report/docx", "recochat-report.docx"));
    els.exportCsvBtn.addEventListener("click", () => exportReport("/api/report/csv", "recochat-papers.csv"));
    els.exportSummaryPdfBtn.addEventListener("click", async () => {
      els.reportStatus.textContent = "Generating summary PDF...";
      els.reportStatus.classList.remove("error", "hidden");
      try {
        const active = getActiveChat();
        const messages =
          active && active.messages.length
            ? active.messages.map((m) => ({ role: m.role, content: m.content }))
            : [
                {
                  role: "assistant",
                  content:
                    (state.analysis && state.analysis.overview) ||
                    "No synthesis overview or chat messages recorded yet.",
                },
              ];
        await downloadPdfFromSection(
          "dashboard",
          state.query || (active && active.title) || "Recochat Research Summary",
          { messages },
          "recochat-summary.pdf"
        );
        els.reportStatus.textContent = "Downloaded recochat-summary.pdf";
      } catch (err) {
        els.reportStatus.textContent = err.message;
        els.reportStatus.classList.add("error");
      }
    });

    // Modal close buttons & backdrop clicks
    els.deleteCancelBtn.addEventListener("click", () => {
      pendingDeleteChatId = null;
      closeModal("delete-confirm-modal");
    });

    els.deleteConfirmBtn.addEventListener("click", async () => {
      const chatId = pendingDeleteChatId;
      pendingDeleteChatId = null;
      closeModal("delete-confirm-modal");
      if (chatId) {
        await deleteChat(chatId);
      }
    });

    els.logoutCancelBtn.addEventListener("click", () => {
      closeModal("logout-confirm-modal");
    });

    els.logoutConfirmBtn.addEventListener("click", async () => {
      closeModal("logout-confirm-modal");
      await handleLogout();
    });

    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.closeModal === "delete-confirm-modal") {
          pendingDeleteChatId = null;
        }
        closeModal(btn.dataset.closeModal);
      });
    });
    [els.authModal, els.settingsModal, els.analystModal, els.deleteConfirmModal, els.logoutConfirmModal, els.adminModal].forEach((backdrop) => {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) {
          if (backdrop === els.deleteConfirmModal) {
            pendingDeleteChatId = null;
          }
          backdrop.classList.add("hidden");
        }
      });
    });

    // Composer & Attach popup
    els.attachMenuBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const isOpen = !els.attachPopup.classList.contains("hidden");
      els.attachPopup.classList.toggle("hidden", isOpen);
      els.attachMenuBtn.setAttribute("aria-expanded", String(!isOpen));
    });
    document.addEventListener("click", () => {
      els.attachPopup.classList.add("hidden");
      els.attachMenuBtn.setAttribute("aria-expanded", "false");
    });
    els.uploadFilesAction.addEventListener("click", () => {
      els.attachPopup.classList.add("hidden");
      els.fileUploadInput.click();
    });
    els.uploadFolderAction.addEventListener("click", () => {
      els.attachPopup.classList.add("hidden");
      els.folderUploadInput.click();
    });
    els.fileUploadInput.addEventListener("change", (e) => {
      processFiles(e.target.files);
      e.target.value = "";
    });
    els.folderUploadInput.addEventListener("change", (e) => {
      processFiles(e.target.files);
      e.target.value = "";
    });

    // Drag & drop files onto composer
    ["dragenter", "dragover"].forEach((evt) => {
      els.composerCard.addEventListener(evt, (e) => {
        e.preventDefault();
        els.composerCard.classList.add("drag-over");
      });
    });
    ["dragleave", "drop"].forEach((evt) => {
      els.composerCard.addEventListener(evt, (e) => {
        e.preventDefault();
        els.composerCard.classList.remove("drag-over");
      });
    });
    els.composerCard.addEventListener("drop", (e) => {
      if (e.dataTransfer && e.dataTransfer.files) {
        processFiles(e.dataTransfer.files);
      }
    });

    els.composerInput.addEventListener("input", autoResizeInput);
    els.composerInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendChatMessage();
      }
    });
    els.sendBtn.addEventListener("click", sendChatMessage);
    els.discoverPapersBtn.addEventListener("click", runDiscoverPapersFromComposer);

    // Voice message (Web Speech API dictation with MediaRecorder fallback)
    let speechRecognition = null;
    let mediaRecorder = null;
    let mediaStream = null;
    let audioChunks = [];
    let isRecordingVoice = false;
    let voiceBaseText = "";

    function setVoiceRecordingUI(active) {
      isRecordingVoice = active;
      if (!els.voiceBtn) return;
      els.voiceBtn.classList.toggle("recording", active);
      els.voiceBtn.setAttribute("aria-pressed", String(active));
      els.voiceBtn.title = active ? "Stop voice recording" : "Voice message";
    }

    function stopMediaTracks() {
      if (mediaStream) {
        mediaStream.getTracks().forEach((t) => t.stop());
        mediaStream = null;
      }
    }

    async function getHighQualityMicStream() {
      const constraints = {
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
          sampleRate: { ideal: 48000 },
        },
      };
      try {
        return await navigator.mediaDevices.getUserMedia(constraints);
      } catch {
        return await navigator.mediaDevices.getUserMedia({ audio: true });
      }
    }

    async function startMediaRecorderFallback() {
      if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && typeof MediaRecorder !== "undefined")) {
        showToast("Voice messages are not supported in this browser.", true);
        return;
      }
      try {
        mediaStream = await getHighQualityMicStream();
        audioChunks = [];
        const preferredMime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find(
          (m) => typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported(m)
        );
        const recOptions = { audioBitsPerSecond: 128000 };
        if (preferredMime) recOptions.mimeType = preferredMime;
        try {
          mediaRecorder = new MediaRecorder(mediaStream, recOptions);
        } catch {
          mediaRecorder = new MediaRecorder(mediaStream);
        }
        mediaRecorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) audioChunks.push(e.data);
        };
        mediaRecorder.onstop = async () => {
          stopMediaTracks();
          setVoiceRecordingUI(false);
          if (!audioChunks.length) return;
          const mimeType = mediaRecorder.mimeType || "audio/webm";
          const blob = new Blob(audioChunks, { type: mimeType });
          const ext = mimeType.includes("mp4") ? "m4a" : "webm";
          const filename = `voice-${Date.now()}.${ext}`;

          showToast("Transcribing voice clearly...");
          try {
            const form = new FormData();
            form.append("audio", blob, filename);
            form.append("language", "tanglish");
            const res = await fetch("/api/transcribe", { method: "POST", body: form });
            const data = await res.json().catch(() => ({}));
            if (res.ok && data.text) {
              const existing = els.composerInput.value.trim();
              els.composerInput.value = existing ? `${existing} ${data.text}` : data.text;
              autoResizeInput();
              els.composerInput.focus();
              showToast(`Voice transcribed (${data.provider || "AI"}). Review or press Send.`);
            } else {
              throw new Error(data.error || "Could not transcribe audio.");
            }
          } catch (err) {
            state.attachments.push({ name: filename, size: blob.size, kind: "audio" });
            renderAttachmentChips();
            showToast(err.message || "Saved as voice attachment.", true);
          }
        };
        mediaRecorder.start(250);
        setVoiceRecordingUI(true);
        showToast("Listening (HD mic)... Speak in English, Tamil, or Tanglish, then tap mic to stop.");
      } catch {
        stopMediaTracks();
        setVoiceRecordingUI(false);
        showToast("Microphone access is unavailable or denied.", true);
      }
    }

    async function toggleVoiceMessage() {
      if (!els.voiceBtn) return;

      if (isRecordingVoice) {
        if (speechRecognition) {
          try { speechRecognition.stop(); } catch { /* ignore */ }
        }
        if (mediaRecorder && mediaRecorder.state !== "inactive") {
          try { mediaRecorder.stop(); } catch { /* ignore */ }
        }
        setVoiceRecordingUI(false);
        return;
      }

      await startMediaRecorderFallback();
    }

    if (els.voiceBtn) {
      els.voiceBtn.addEventListener("click", toggleVoiceMessage);
    }

    // Live cross-device & cross-tab sync listeners
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && state.user) {
        checkLiveSync();
      }
    });
    window.addEventListener("focus", () => {
      if (state.user) checkLiveSync();
    });
    window.addEventListener("online", () => {
      if (state.user) checkLiveSync();
    });
    if (syncChannel) {
      syncChannel.addEventListener("message", (event) => {
        const data = event.data || {};
        if (state.user && data.userId === state.user.id) {
          checkLiveSync();
        }
      });
    }
  }

  // --- Init ---
  applyTheme(localStorage.getItem(STORAGE_THEME_KEY) || "light");
  renderUsage();
  bindEvents();
  refreshAuth();
})();
