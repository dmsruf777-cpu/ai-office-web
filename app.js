/* AI 비서실 대시보드 — 로그인 게이트 + 비서실 지시 + 에이전트 채팅방
 * 세션 토큰은 sessionStorage에만 둡니다. 비밀값(공용 키)은 여기에 없습니다.
 */
(function () {
  "use strict";

  var CFG = window.AI_OFFICE_CONFIG || {};
  var K = {
    token: "aiOfficeToken",
    email: "aiOfficeEmail",
    orders: "aiOfficeOrders",
    hidden: "aiOfficeHidden",
    mode: "aiOfficeMode",
    turns: "aiOfficeTurns"
  };
  var POLL_ORDERS_MS = 25000;
  var POLL_ROOM_MS = 28000;

  var SPEAKER = {
    pickle: { label: "피클 AI", avatar: "피", cls: "pickle" },
    "agent-room": { label: "메타 뮤즈", avatar: "뮤", cls: "muse" },
    web: { label: "메타 뮤즈", avatar: "뮤", cls: "muse" }
  };

  var state = {
    token: null,
    email: null,
    tab: "orders",
    target: "pickle",
    mode: "meeting",
    turns: 4,
    items: [],
    orders: [],
    hidden: {},
    acked: {},
    timers: [],
    lastErrorAt: 0,
    sending: false
  };

  function $(id) { return document.getElementById(id); }

  function make(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function stripHeader(text) {
    return String(text || "").replace(/^\s*\[자동 회의\s*\d+\s*\/\s*\d+\]\s*주제:\s*/i, "").trim();
  }

  function speakerOf(source) { return SPEAKER[source] || { label: source || "?", avatar: "?", cls: "muse" }; }

  function timeLabel(iso) {
    if (!iso) return "";
    var date = new Date(iso);
    if (isNaN(date.getTime())) return "";
    var hh = String(date.getHours()).padStart(2, "0");
    var mm = String(date.getMinutes()).padStart(2, "0");
    return hh + ":" + mm;
  }

  function toast(message) {
    var node = $("toast");
    node.textContent = message;
    node.hidden = false;
    clearTimeout(toast._timer);
    toast._timer = setTimeout(function () { node.hidden = true; }, 3200);
  }

  // ---------- API ----------

  function relayBase() {
    return String(CFG.RELAY_URL || "").replace(/\/+$/, "");
  }

  function configReady() {
    var clientId = String(CFG.GOOGLE_CLIENT_ID || "");
    var relay = String(CFG.RELAY_URL || "");
    return !!clientId && !!relay && clientId.indexOf("PUT_") !== 0 && relay.indexOf("PUT_") !== 0;
  }

  async function api(path, options) {
    options = options || {};
    var headers = { Accept: "application/json" };
    if (options.body) headers["Content-Type"] = "application/json";
    if (state.token) headers.Authorization = "Bearer " + state.token;
    var response;
    try {
      response = await fetch(relayBase() + path, {
        method: options.method || "GET",
        headers: headers,
        body: options.body ? JSON.stringify(options.body) : undefined
      });
    } catch (error) {
      reportNetworkError();
      throw error;
    }
    var data = null;
    try { data = await response.json(); } catch (error) { data = null; }
    if (response.status === 401) {
      signOut("세션이 끝났어요. 다시 로그인해 주세요.");
      throw new Error("unauthorized");
    }
    return { ok: response.ok, status: response.status, data: data };
  }

  function reportNetworkError() {
    var now = Date.now();
    if (now - state.lastErrorAt > 20000) {
      state.lastErrorAt = now;
      toast("릴레이에 연결하지 못했어요. 잠시 뒤 다시 시도할게요.");
    }
  }

  // ---------- 로그인 ----------

  function initGoogle() {
    var hint = $("config-hint");
    var slot = $("gsi-button");
    hint.hidden = configReady();
    if (!configReady()) {
      slot.textContent = "";
      return;
    }
    if (!(window.google && google.accounts && google.accounts.id)) {
      // GIS 스크립트가 아직이면 잠깐 기다렸다 다시 시도합니다.
      clearTimeout(initGoogle._timer);
      initGoogle._timer = setTimeout(initGoogle, 600);
      return;
    }
    google.accounts.id.initialize({
      client_id: CFG.GOOGLE_CLIENT_ID,
      callback: onCredential,
      auto_select: false,
      ux_mode: "popup"
    });
    slot.textContent = "";
    google.accounts.id.renderButton(slot, {
      theme: "outline",
      size: "large",
      shape: "pill",
      text: "signin_with",
      logo_alignment: "left",
      locale: "ko",
      width: 300
    });
  }

  async function onCredential(response) {
    $("login-error").textContent = "";
    var result;
    try {
      result = await api("/api/auth/google", { method: "POST", body: { id_token: response.credential } });
    } catch (error) {
      $("login-error").textContent = "로그인 중 문제가 생겼어요. 다시 시도해 주세요.";
      return;
    }
    if (!result.ok) {
      var message = "로그인하지 못했어요.";
      if (result.status === 403) message = "이 계정은 허용 목록에 없어요.";
      if (result.status === 503) message = "릴레이에 로그인 설정(클라이언트 ID·허용 이메일)이 아직 없어요.";
      $("login-error").textContent = message;
      return;
    }
    state.token = result.data.token;
    state.email = result.data.email;
    sessionStorage.setItem(K.token, state.token);
    sessionStorage.setItem(K.email, state.email);
    showApp();
  }

  function signOut(message) {
    state.token = null;
    state.email = null;
    state.items = [];
    state.acked = {};
    sessionStorage.removeItem(K.token);
    sessionStorage.removeItem(K.email);
    state.timers.forEach(clearInterval);
    state.timers = [];
    $("app-view").hidden = true;
    $("login-view").hidden = false;
    $("login-error").textContent = message || "";
    if (window.google && google.accounts && google.accounts.id) {
      try { google.accounts.id.disableAutoSelect(); } catch (error) { /* 무시 */ }
    }
    initGoogle();
  }

  function showApp() {
    $("login-view").hidden = true;
    $("app-view").hidden = false;
    $("who-email").textContent = state.email || "";
    loadLocalState();
    switchTab(state.tab);
    renderModeControls();
    loadFeed(true);
    pollOrders();
    pollRoom();
    state.timers.push(setInterval(pollOrders, POLL_ORDERS_MS));
    state.timers.push(setInterval(pollRoom, POLL_ROOM_MS));
  }

  function loadLocalState() {
    try { state.orders = JSON.parse(sessionStorage.getItem(K.orders) || "[]"); } catch (error) { state.orders = []; }
    if (!Array.isArray(state.orders)) state.orders = [];
    try { state.hidden = JSON.parse(sessionStorage.getItem(K.hidden) || "{}") || {}; } catch (error) { state.hidden = {}; }
    var mode = sessionStorage.getItem(K.mode);
    if (mode === "single" || mode === "meeting") state.mode = mode;
    var turns = parseInt(sessionStorage.getItem(K.turns) || "", 10);
    if ([4, 6, 8].indexOf(turns) >= 0) state.turns = turns;
  }

  // ---------- 탭 ----------

  function switchTab(tab) {
    state.tab = tab;
    ["orders", "room"].forEach(function (name) {
      var button = $("tab-btn-" + name);
      var panel = $("tab-" + name);
      var active = name === tab;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
      panel.hidden = !active;
    });
    if (tab === "room") scrollToBottom();
    if (tab === "orders") renderOrders();
  }

  // ---------- 피드 ----------

  async function loadFeed(scroll) {
    var result;
    try {
      result = await api("/api/agent-chat/feed?limit=100");
    } catch (error) {
      return;
    }
    if (!result.ok || !result.data) return;
    state.items = result.data.items || [];
    renderOrders();
    renderRoom(scroll);
  }

  function pollOrders() { loadFeed(false); }

  function pollRoom() {
    loadFeed(state.tab === "room");
  }

  function itemById(id) {
    for (var index = 0; index < state.items.length; index += 1) {
      if (state.items[index].id === id) return state.items[index];
    }
    return null;
  }

  // ---------- 비서실 지시 ----------

  function renderOrders() {
    var list = $("order-list");
    list.textContent = "";
    var ids = state.orders.slice(-30).reverse();
    var shown = 0;
    var toAck = [];

    ids.forEach(function (id) {
      var item = itemById(id);
      if (!item) return;
      shown += 1;
      var speaker = speakerOf(item.source);
      var row = make("li", "order");
      var top = make("div", "order-top");
      top.appendChild(make("span", "order-target " + speaker.cls, speaker.label));
      top.appendChild(make("span", "order-time", timeLabel(item.created_at)));
      var stateBadge = make(
        "span",
        "order-state" + (item.status === "done" ? " done" : ""),
        item.status === "done" ? "답변 도착" : "대기 중"
      );
      top.appendChild(stateBadge);
      row.appendChild(top);
      row.appendChild(make("p", "order-message", stripHeader(item.message)));
      if (item.status === "done" && item.reply) {
        row.appendChild(make("p", "order-reply", item.reply));
        if (!item.acked && !state.acked[item.id]) {
          state.acked[item.id] = true;
          toAck.push(item.id);
        }
      }
      list.appendChild(row);
    });

    $("order-empty").hidden = shown > 0;
    $("order-count").textContent = shown ? shown + "건" : "";
    if (toAck.length) sendAck(toAck);
  }

  async function sendAck(ids) {
    try {
      await api("/api/muse-chat/ack", { method: "POST", body: { ids: ids } });
    } catch (error) {
      ids.forEach(function (id) { delete state.acked[id]; });
    }
  }

  async function sendOrder() {
    var input = $("order-input");
    var text = input.value.trim();
    if (!text) { toast("지시를 한 줄 적어 주세요."); return; }
    if (state.sending) return;
    state.sending = true;
    $("order-send").disabled = true;
    $("order-status").textContent = "보내는 중…";
    var result;
    try {
      result = await api("/api/muse-chat/send", {
        method: "POST",
        body: { message: text, target: state.target, meeting_turns: 1 }
      });
    } catch (error) {
      $("order-status").textContent = "";
      state.sending = false;
      $("order-send").disabled = false;
      return;
    }
    state.sending = false;
    $("order-send").disabled = false;
    if (!result.ok || !result.data || !result.data.item) {
      $("order-status").textContent = "보내지 못했어요.";
      toast("지시를 보내지 못했어요.");
      return;
    }
    var item = result.data.item;
    state.orders.push(item.id);
    sessionStorage.setItem(K.orders, JSON.stringify(state.orders.slice(-50)));
    input.value = "";
    $("order-status").textContent = "다음 답변을 기다려요";
    if (state.items.length) state.items.push(item);
    renderOrders();
    loadFeed(false);
  }

  // ---------- 채팅방 ----------

  function receiverLabel(source) { return speakerOf(source).label; }

  function addAvatar(parent, speaker) {
    var avatar = make("div", "avatar " + speaker.cls, speaker.avatar);
    avatar.setAttribute("aria-hidden", "true");
    parent.appendChild(avatar);
  }

  function buildBubble(item, speaker, text) {
    var wrapper = make("div", "msg");
    addAvatar(wrapper, speaker);
    var body = make("div", "msg-body");
    body.appendChild(make("div", "name", speaker.label));
    var bubble = make("div", "bubble " + speaker.cls);
    if (text === null) {
      var typing = make("span", "typing");
      typing.appendChild(make("i"));
      typing.appendChild(make("i"));
      typing.appendChild(make("i"));
      bubble.appendChild(typing);
      bubble.setAttribute("aria-label", speaker.label + " 답변 중");
    } else {
      bubble.textContent = text;
    }
    body.appendChild(bubble);
    wrapper.appendChild(body);
    return wrapper;
  }

  function buildMine(text) {
    var wrapper = make("div", "msg mine");
    addAvatar(wrapper, { cls: "me", avatar: "나", label: "나" });
    var body = make("div", "msg-body");
    body.appendChild(make("div", "name", "나"));
    var bubble = make("div", "bubble me", text);
    body.appendChild(bubble);
    wrapper.appendChild(body);
    return wrapper;
  }

  function renderRoom(scroll) {
    var feed = $("room-feed");
    var nearBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;

    var visible = state.items.filter(function (item) { return !state.hidden[item.id]; });
    visible.sort(function (a, b) {
      return String(a.created_at).localeCompare(String(b.created_at)) ||
        (a.turn_index || 0) - (b.turn_index || 0);
    });

    var fragment = document.createDocumentFragment();
    var waiting = false;

    visible.forEach(function (item) {
      var speaker = speakerOf(item.source);
      var done = item.status === "done";
      if (!done) waiting = true;

      if (item.meeting_id) {
        var turn = item.turn_index || 1;
        var max = item.max_turns || 1;
        if (turn === 1) {
          var card = make("div", "topic-card");
          card.appendChild(make("b", null, "📋 주제 · " + max + "턴 회의"));
          card.appendChild(make("span", null, item.topic || stripHeader(item.message)));
          fragment.appendChild(card);
        } else {
          var badgeText = done
            ? "🤝 회의 " + turn + "/" + max + " · " + receiverLabel(item.source) + " 답변 도착"
            : "🤝 회의 " + turn + "/" + max + " · " + receiverLabel(item.source) + "에게 전달 중";
          fragment.appendChild(make("div", "relay-badge", badgeText));
        }
        if (done && item.reply) {
          fragment.appendChild(buildBubble(item, speaker, item.reply));
        } else if (!done) {
          fragment.appendChild(buildBubble(item, speaker, null));
        }
        return;
      }

      fragment.appendChild(buildMine(stripHeader(item.message)));
      if (done && item.reply) {
        fragment.appendChild(buildBubble(item, speaker, item.reply));
      } else if (!done) {
        fragment.appendChild(buildBubble(item, speaker, null));
      }
    });

    feed.textContent = "";
    if (!visible.length) {
      feed.appendChild(make("p", "empty", "아직 대화가 없어요. 아래에 주제를 적으면 회의가 시작돼요."));
    }
    feed.appendChild(fragment);
    var restore = $("room-restore");
    var hasHidden = Object.keys(state.hidden).length > 0;
    restore.hidden = !hasHidden;    $("room-status").textContent = state.tab === "room"
      ? (waiting ? "다음 답변을 기다려요" : "")
      : $("room-status").textContent;

    if (scroll || nearBottom) scrollToBottom();
  }

  function scrollToBottom() {
    var feed = $("room-feed");
    feed.scrollTop = feed.scrollHeight;
  }

  function renderModeControls() {
    document.querySelectorAll("#mode-seg .seg").forEach(function (button) {
      button.classList.toggle("active", button.dataset.mode === state.mode);
    });
    document.querySelectorAll("#turn-pills .pill").forEach(function (button) {
      button.classList.toggle("active", Number(button.dataset.turns) === state.turns);
    });
    $("turn-pills").hidden = state.mode !== "meeting";
    $("room-input").placeholder = state.mode === "meeting"
      ? "주제를 적으면 " + state.turns + "턴 회의가 시작돼요"
      : "메타 뮤즈에게 한 번 물어보기";
  }

  async function sendRoom() {
    var input = $("room-input");
    var text = input.value.trim();
    if (!text) { toast("주제나 질문을 적어 주세요."); return; }
    if (state.sending) return;
    state.sending = true;
    $("room-send").disabled = true;
    var body = {
      message: text,
      target: "muse",
      meeting_turns: state.mode === "meeting" ? state.turns : 1
    };
    if (state.mode === "meeting") body.topic = text;
    try {
      var result = await api("/api/muse-chat/send", { method: "POST", body: body });
      if (!result.ok) {
        toast("보내지 못했어요. 잠시 뒤 다시 시도해 주세요.");
      } else {
        input.value = "";
        input.style.height = "";
        $("room-status").textContent = "다음 답변을 기다려요";
        await loadFeed(true);
      }
    } catch (error) {
      /* 네트워크 오류는 이미 알렸습니다. */
    }
    state.sending = false;
    $("room-send").disabled = false;
  }

  function tidyRoom() {
    var hiddenAny = false;
    state.items.forEach(function (item) {
      if (item.status === "done" && !state.hidden[item.id]) {
        state.hidden[item.id] = true;
        hiddenAny = true;
      }
    });
    if (!hiddenAny) { toast("정리할 완료 항목이 없어요."); return; }
    sessionStorage.setItem(K.hidden, JSON.stringify(state.hidden));
    renderRoom(false);
  }

  function restoreRoom() {
    state.hidden = {};
    sessionStorage.removeItem(K.hidden);
    $("room-restore").hidden = true;
    renderRoom(true);
  }

  // ---------- 이벤트 ----------

  function bind() {
    $("logout").addEventListener("click", function () { signOut(""); });

    $("tab-btn-orders").addEventListener("click", function () { switchTab("orders"); });
    $("tab-btn-room").addEventListener("click", function () { switchTab("room"); });

    document.querySelectorAll("#target-seg .seg").forEach(function (button) {
      button.addEventListener("click", function () {
        state.target = button.dataset.target;
        document.querySelectorAll("#target-seg .seg").forEach(function (other) {
          other.classList.toggle("active", other === button);
        });
      });
    });

    $("order-send").addEventListener("click", sendOrder);
    $("order-input").addEventListener("keydown", function (event) {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") sendOrder();
    });

    document.querySelectorAll("#mode-seg .seg").forEach(function (button) {
      button.addEventListener("click", function () {
        state.mode = button.dataset.mode;
        sessionStorage.setItem(K.mode, state.mode);
        renderModeControls();
      });
    });

    document.querySelectorAll("#turn-pills .pill").forEach(function (button) {
      button.addEventListener("click", function () {
        state.turns = Number(button.dataset.turns);
        sessionStorage.setItem(K.turns, String(state.turns));
        renderModeControls();
      });
    });

    $("room-send").addEventListener("click", sendRoom);
    $("room-input").addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        sendRoom();
      }
    });
    $("room-input").addEventListener("input", function () {
      var input = $("room-input");
      input.style.height = "auto";
      input.style.height = Math.min(input.scrollHeight, 120) + "px";
    });

    $("room-tidy").addEventListener("click", tidyRoom);
    $("room-restore").addEventListener("click", restoreRoom);

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && state.token) loadFeed(state.tab === "room");
    });
  }

  function boot() {
    bind();
    state.token = sessionStorage.getItem(K.token);
    state.email = sessionStorage.getItem(K.email);
    if (state.token) {
      showApp();
    } else {
      $("login-view").hidden = false;
      initGoogle();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
