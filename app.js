import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getDatabase,
  ref,
  push,
  update,
  set,
  onChildAdded,
  onChildChanged,
  onValue,
  onDisconnect,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";

// ---------- Firebase ----------
const firebaseConfig = {
  apiKey: "AIzaSyD45zWaSxWEbxWHang37yHjGhRc0uZf2b4",
  authDomain: "falconia-76c0a.firebaseapp.com",
  databaseURL: "https://falconia-76c0a-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "falconia-76c0a",
  storageBucket: "falconia-76c0a.firebasestorage.app",
  messagingSenderId: "825649906077",
  appId: "1:825649906077:web:2d80e3c40f2b216a3c2f74",
  measurementId: "G-L4H9ZCEELZ",
};

const app = initializeApp(firebaseConfig);
const db = getDatabase(app);
const messagesRef = ref(db, "messages");
const usersRef = ref(db, "users");

// ---------- DOM ----------
const $ = (id) => document.getElementById(id);
const loginEl = $("login");
const loginForm = $("login-form");
const nicknameInput = $("nickname");
const chatEl = $("chat");
const listEl = $("messages");
const loaderEl = $("loader");
const statusEl = $("group-status");
const input = $("message-input");
const sendBtn = $("send-btn");
const composer = $("composer");
const scrollBtn = $("scroll-down");
const badgeEl = $("unread-badge");
const changeNameBtn = $("change-name");
const themeBtn = $("theme-toggle");

// ---------- Тема ----------
const LS_THEME = "falconia_theme";
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  $("icon-moon").classList.toggle("hidden", t === "light");
  $("icon-sun").classList.toggle("hidden", t !== "light");
  document.querySelector('meta[name="theme-color"]').content = t === "light" ? "#eef0fb" : "#0d1020";
}
applyTheme(
  localStorage.getItem(LS_THEME) ||
    (window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark")
);
themeBtn.addEventListener("click", () => {
  const t = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  localStorage.setItem(LS_THEME, t);
  applyTheme(t);
});

// ---------- Користувач ----------
const LS_UID = "falconia_uid";
const LS_NAME = "falconia_name";

function makeId() {
  if (crypto.randomUUID) return crypto.randomUUID().replace(/-/g, "");
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

const me = {
  uid: localStorage.getItem(LS_UID) || makeId(),
  name: localStorage.getItem(LS_NAME) || "",
};
localStorage.setItem(LS_UID, me.uid);

// ---------- Стан ----------
const messages = new Map(); // id -> data
const nodes = new Map(); // id -> DOM element (.msg)
const pending = new Set(); // id повідомлень, ще не збережених на сервері
const markedRead = new Set(); // id, які ми вже позначили прочитаними
const visible = new Set(); // id вхідних повідомлень, що зараз на екрані
let users = {};
let lastId = null;
let initialLoaded = false;
let started = false;

// ---------- Утиліти ----------
const NAME_COLORS = ["#ff8e86", "#ffb86c", "#c39bff", "#7fd88f", "#6ec9e0", "#70b0ff", "#ff8ac2", "#e6c86b"];
function colorFor(uid) {
  let h = 0;
  for (const ch of uid) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return NAME_COLORS[h % NAME_COLORS.length];
}

const timeFmt = new Intl.DateTimeFormat("uk-UA", { hour: "2-digit", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat("uk-UA", { day: "numeric", month: "long" });
const dayYearFmt = new Intl.DateTimeFormat("uk-UA", { day: "numeric", month: "long", year: "numeric" });
const fullFmt = new Intl.DateTimeFormat("uk-UA", { dateStyle: "long", timeStyle: "short" });

function tsOf(m) {
  return typeof m.createdAt === "number" ? m.createdAt : Date.now();
}
function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}
function dayLabel(ts) {
  const d = new Date(ts);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (dayKey(ts) === dayKey(today)) return "Сьогодні";
  if (dayKey(ts) === dayKey(yesterday)) return "Вчора";
  return d.getFullYear() === today.getFullYear() ? dayFmt.format(d) : dayYearFmt.format(d);
}

function pluralUk(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

// Безпечний текст + клікабельні посилання
const URL_RE = /(https?:\/\/[^\s<]+)/g;
function renderText(el, text) {
  const parts = text.split(URL_RE);
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      const a = document.createElement("a");
      a.href = part;
      a.textContent = part;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      el.appendChild(a);
    } else if (part) {
      el.appendChild(document.createTextNode(part));
    }
  });
}

const ICON_ONE = '<svg viewBox="0 0 18 12"><path d="M4.5 6.5 7.5 9.5 13.5 2.5"/></svg>';
const ICON_TWO = '<svg viewBox="0 0 18 12"><path d="M1.5 6.5 4.5 9.5 10.5 2.5"/><path d="M7.5 9.2 7.8 9.5 13.8 2.5"/></svg>';
const ICON_CLOCK = '<svg viewBox="0 0 18 12"><circle cx="9" cy="6" r="4.5"/><path d="M9 3.5V6l1.6 1.2"/></svg>';

// 1–3 емодзі без тексту показуємо великими
const EMOJI_ONLY_RE = /^(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|\p{Emoji_Modifier})*\s*){1,3}$/u;
function isJumbo(text) {
  return EMOJI_ONLY_RE.test(text.trim());
}

function readersOf(m) {
  return Object.keys(m.readBy || {}).filter((u) => u !== m.uid);
}

function isNearBottom() {
  return listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 120;
}
function scrollToBottom(smooth = false) {
  listEl.scrollTo({ top: listEl.scrollHeight, behavior: smooth ? "smooth" : "auto" });
}

// ---------- Рендер повідомлень ----------
function updateChecks(id) {
  const m = messages.get(id);
  const el = nodes.get(id);
  if (!m || !el || m.uid !== me.uid) return;
  const checks = el.querySelector(".checks");
  const bubble = el.querySelector(".bubble");
  const readers = readersOf(m);
  if (pending.has(id)) {
    checks.className = "checks pending";
    checks.innerHTML = ICON_CLOCK;
    bubble.title = "Надсилається…";
  } else if (readers.length) {
    checks.className = "checks read";
    checks.innerHTML = ICON_TWO;
    const names = readers.map((u) => users[u]?.name || "користувач");
    bubble.title = `Прочитали: ${names.join(", ")}`;
  } else {
    checks.className = "checks";
    checks.innerHTML = ICON_ONE;
    bubble.title = "Надіслано, ще не прочитано";
  }
}

function stateCard(icon, title, body) {
  const card = document.createElement("div");
  card.className = "state-card";
  const i = document.createElement("div");
  i.className = "state-icon";
  i.textContent = icon;
  const h = document.createElement("div");
  h.className = "state-title";
  h.textContent = title;
  card.append(i, h);
  if (body) {
    const b = document.createElement("div");
    b.className = "state-body";
    if (body instanceof Node) b.appendChild(body);
    else b.textContent = body;
    card.appendChild(b);
  }
  return card;
}

function addMessage(id, m) {
  if (loaderEl.isConnected) loaderEl.remove();
  const emptyEl = listEl.querySelector(".state-card");
  if (emptyEl) emptyEl.remove();

  messages.set(id, m);
  const ts = tsOf(m);
  const prev = lastId ? messages.get(lastId) : null;
  const prevTs = prev ? tsOf(prev) : 0;

  if (!prev || dayKey(prevTs) !== dayKey(ts)) {
    const sep = document.createElement("div");
    sep.className = "date-sep";
    sep.textContent = dayLabel(ts);
    listEl.appendChild(sep);
  }

  const sameGroup =
    prev && prev.uid === m.uid && dayKey(prevTs) === dayKey(ts) && ts - prevTs < 5 * 60 * 1000;
  if (sameGroup) nodes.get(lastId)?.classList.remove("last");

  const isOut = m.uid === me.uid;
  const row = document.createElement("div");
  row.className = `msg ${isOut ? "out" : "in"} last${sameGroup ? "" : " first"}${
    isJumbo(String(m.text || "")) ? " jumbo" : ""
  }`;
  row.dataset.id = id;

  const bubble = document.createElement("div");
  bubble.className = "bubble";

  if (!isOut && !sameGroup) {
    const author = document.createElement("div");
    author.className = "author";
    author.style.color = colorFor(m.uid);
    author.textContent = m.name || "Анонім";
    bubble.appendChild(author);
  }

  const text = document.createElement("div");
  text.className = "text";

  const meta = document.createElement("span");
  meta.className = "meta";
  const time = document.createElement("time");
  time.textContent = timeFmt.format(new Date(ts));
  time.title = fullFmt.format(new Date(ts));
  meta.appendChild(time);
  if (isOut) {
    const checks = document.createElement("span");
    checks.className = "checks";
    meta.appendChild(checks);
  }

  renderText(text, String(m.text || ""));
  text.appendChild(meta);
  bubble.appendChild(text);
  row.appendChild(bubble);
  listEl.appendChild(row);

  nodes.set(id, row);
  lastId = id;

  if (isOut) updateChecks(id);
  else if (!m.readBy?.[me.uid]) observer.observe(row);
}

function refreshTime(id) {
  const m = messages.get(id);
  const el = nodes.get(id);
  if (!m || !el) return;
  const t = el.querySelector("time");
  t.textContent = timeFmt.format(new Date(tsOf(m)));
  t.title = fullFmt.format(new Date(tsOf(m)));
}

// ---------- Прочитано / непрочитано ----------
const observer = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      const id = e.target.dataset.id;
      if (e.isIntersecting) visible.add(id);
      else visible.delete(id);
    }
    markVisibleAsRead();
  },
  { root: listEl, threshold: 0.6 }
);

function markVisibleAsRead() {
  if (!initialLoaded || document.visibilityState !== "visible" || !document.hasFocus()) return;
  const upd = {};
  for (const id of visible) {
    const m = messages.get(id);
    if (!m || m.uid === me.uid || m.readBy?.[me.uid] || markedRead.has(id)) continue;
    markedRead.add(id);
    upd[`messages/${id}/readBy/${me.uid}`] = serverTimestamp();
    observer.unobserve(nodes.get(id));
    visible.delete(id);
  }
  if (Object.keys(upd).length) update(ref(db), upd).catch(console.error);
  updateUnreadBadge();
}

function unreadCount() {
  let n = 0;
  for (const [id, m] of messages) {
    if (m.uid !== me.uid && !m.readBy?.[me.uid] && !markedRead.has(id)) n++;
  }
  return n;
}

function updateUnreadBadge() {
  const n = unreadCount();
  badgeEl.textContent = n > 99 ? "99+" : String(n);
  badgeEl.classList.toggle("hidden", n === 0);
  document.title = n ? `(${n}) Для друзів` : "Для друзів";
}

function insertUnreadSeparator() {
  for (const [id, m] of messages) {
    if (m.uid !== me.uid && !m.readBy?.[me.uid]) {
      const sep = document.createElement("div");
      sep.className = "unread-sep";
      const label = document.createElement("span");
      label.textContent = "Непрочитані повідомлення";
      sep.appendChild(label);
      const row = nodes.get(id);
      // якщо перед повідомленням стоїть роздільник дати — ставимо після нього
      listEl.insertBefore(sep, row);
      return sep;
    }
  }
  return null;
}

document.addEventListener("visibilitychange", markVisibleAsRead);
window.addEventListener("focus", markVisibleAsRead);

// ---------- Скрол ----------
listEl.addEventListener("scroll", () => {
  scrollBtn.classList.toggle("hidden", isNearBottom());
});
scrollBtn.addEventListener("click", () => scrollToBottom(true));

// ---------- Підписки на базу ----------
function subscribe() {
  onChildAdded(
    messagesRef,
    (snap) => {
      const id = snap.key;
      if (messages.has(id)) return;
      const stick = isNearBottom();
      addMessage(id, snap.val());
      if (!initialLoaded) return;
      if (snap.val().uid === me.uid || stick) scrollToBottom(true);
      updateUnreadBadge();
      scrollBtn.classList.toggle("hidden", isNearBottom());
    },
    onDbError
  );

  onChildChanged(messagesRef, (snap) => {
    const id = snap.key;
    const old = messages.get(id);
    messages.set(id, snap.val());
    if (old && old.createdAt !== snap.val().createdAt) refreshTime(id);
    updateChecks(id);
  });

  // "value" спрацьовує після всіх початкових child_added — значить, історія завантажена
  onValue(
    messagesRef,
    () => {
      initialLoaded = true;
      if (messages.size === 0) {
        loaderEl.remove();
        const hello = document.createElement("button");
        hello.type = "button";
        hello.className = "state-action";
        hello.textContent = "Привіт усім! 👋";
        hello.addEventListener("click", () => {
          input.value = hello.textContent;
          autosize();
          composer.requestSubmit();
        });
        const body = document.createElement("div");
        body.append("Тут поки тихо. Почніть розмову першими —", document.createElement("br"), "або просто привітайтеся:", hello);
        listEl.appendChild(stateCard("👋", "Ласкаво просимо!", body));
      }
      const sep = insertUnreadSeparator();
      if (sep) sep.scrollIntoView({ block: "start" });
      else scrollToBottom();
      scrollBtn.classList.toggle("hidden", isNearBottom());
      updateUnreadBadge();
      // дати IntersectionObserver перерахувати видимі
      requestAnimationFrame(markVisibleAsRead);
    },
    onDbError,
    { onlyOnce: true }
  );

  onValue(usersRef, (snap) => {
    users = snap.val() || {};
    renderStatus();
    for (const id of nodes.keys()) updateChecks(id);
  });

  onValue(ref(db, ".info/connected"), (snap) => {
    if (snap.val() === true) {
      const meRef = ref(db, `users/${me.uid}`);
      onDisconnect(meRef).update({ online: false, lastSeen: serverTimestamp() });
      update(meRef, { name: me.name, online: true, lastSeen: serverTimestamp() });
      renderStatus();
    } else {
      statusEl.textContent = "очікування мережі…";
      statusEl.classList.remove("online");
    }
  });
}

function renderStatus() {
  const all = Object.values(users);
  const total = all.length;
  const online = all.filter((u) => u.online).length;
  statusEl.textContent =
    `${total} ${pluralUk(total, "учасник", "учасники", "учасників")}` + (online ? `, ${online} онлайн` : "");
  statusEl.classList.toggle("online", online > 0);
}

function onDbError(err) {
  console.error(err);
  if (loaderEl.isConnected) loaderEl.remove();
  if (listEl.querySelector(".state-card.error")) return;
  const card = stateCard(
    "🔒",
    "Немає доступу до бази",
    "Firebase не дозволяє читати повідомлення. Відкрийте Realtime Database → Rules, вставте вміст файлу database.rules.json і натисніть Publish."
  );
  card.classList.add("error");
  listEl.appendChild(card);
  statusEl.textContent = "помилка підключення";
  statusEl.classList.remove("online");
}

// ---------- Надсилання ----------
function autosize() {
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 180) + "px";
  sendBtn.disabled = input.value.trim().length === 0;
}
input.addEventListener("input", autosize);

input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    composer.requestSubmit();
  }
});

composer.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  autosize();
  input.focus();

  const newRef = push(messagesRef);
  pending.add(newRef.key);
  set(newRef, {
    uid: me.uid,
    name: me.name,
    text,
    createdAt: serverTimestamp(),
  })
    .then(() => {
      pending.delete(newRef.key);
      updateChecks(newRef.key);
    })
    .catch((err) => {
      console.error(err);
      pending.delete(newRef.key);
      alert("Не вдалося надіслати повідомлення. Перевірте з'єднання та правила бази.");
    });
});

// ---------- Вхід / зміна нікнейму ----------
function showChat() {
  loginEl.classList.add("hidden");
  chatEl.classList.remove("hidden");
  if (!started) {
    started = true;
    subscribe();
  }
  setTimeout(() => input.focus(), 50);
}

loginForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const name = nicknameInput.value.trim().slice(0, 32);
  if (!name) return;
  me.name = name;
  localStorage.setItem(LS_NAME, name);
  if (started) update(ref(db, `users/${me.uid}`), { name });
  showChat();
});

changeNameBtn.addEventListener("click", () => {
  nicknameInput.value = me.name;
  chatEl.classList.add("hidden");
  loginEl.classList.remove("hidden");
  nicknameInput.focus();
  nicknameInput.select();
});

if (me.name) {
  showChat();
} else {
  nicknameInput.focus();
}
