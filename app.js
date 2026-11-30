/* ══════════════════════════════════════════════════════════════
   합동 비서실 — app
   저장소: Firebase Realtime Database (설정 시) / localStorage (미설정 시)
   ══════════════════════════════════════════════════════════════ */

import { ROOM, BADGES, BADGE_COLORS, STATUSES } from './config.js';
import { firebaseConfig, isFirebaseConfigured, FIREBASE_SDK_VERSION } from './firebase-config.js';
import { createOffice, ZONE_TAB, DESK_SEATS } from './office.js';

/* ───────────── 유틸 ───────────── */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC_MAP[c]);
const uid = () =>
  (crypto.randomUUID && crypto.randomUUID().replace(/-/g, '').slice(0, 12)) ||
  Math.random().toString(36).slice(2, 12);
const now = () => Date.now();

function colorOf(badge) {
  if (BADGE_COLORS[badge]) return BADGE_COLORS[badge];
  let h = 0;
  for (const ch of String(badge || '')) h = (h * 31 + ch.codePointAt(0)) % 360;
  return `hsl(${h} 62% 52%)`;
}
const initialOf = (name) => (String(name || '?').trim()[0] || '?').toUpperCase();

function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const today = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (d.toDateString() === today.toDateString()) return `${hh}:${mm}`;
  const base = `${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
  return d.getFullYear() === today.getFullYear() ? `${base} ${hh}:${mm}` : `${d.getFullYear()}.${base} ${hh}:${mm}`;
}

const safeUrl = (raw) => {
  try {
    const u = new URL(String(raw || '').trim());
    return /^https?:$/.test(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
};
const hostOf = (url) => {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return String(url); }
};
const linkify = (escaped) =>
  escaped.replace(/(https?:\/\/[^\s<]+)/g, (m) => {
    const clean = m.replace(/[.,;:!?)\]]+$/, '');
    const tail = m.slice(clean.length);
    return `<a href="${clean}" target="_blank" rel="noopener noreferrer">${clean}</a>${tail}`;
  });

let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  requestAnimationFrame(() => el.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => { el.hidden = true; }, 220);
  }, 2200);
}

async function sha256(text) {
  if (!crypto?.subtle) return null;
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* ───────────── 상태 ───────────── */

const LS_PROFILE = 'joffice.profile';
const SS_UNLOCK = `joffice.unlocked.${ROOM.id}`;

const state = {
  profile: { name: '', badge: BADGES[0] },
  store: null,
  db: null,
  dbApi: null,
  office: null,
  myPresenceRef: null,
  presenceId: null,
  bubble: '',
  lastPresenceAt: 0,
  mode: 'local',
  connected: null,
  tab: 'chat',
  tagFilter: null,
  data: { messages: [], tasks: [], links: [], presence: [] },
  loadedMessages: false,
};

const pickers = {};

/* ───────────── 저장소: localStorage ───────────── */

class LocalStore {
  constructor(roomId) {
    this.prefix = `joffice.${roomId}.`;
    this.listeners = new Map();
    this.channel = 'BroadcastChannel' in window ? new BroadcastChannel(`joffice:${roomId}`) : null;
    this.channel?.addEventListener('message', (e) => {
      const key = e.data?.key;
      if (key) this.emit(key);
    });
    window.addEventListener('storage', (e) => {
      if (!e.key || !e.key.startsWith(this.prefix)) return;
      this.emit(e.key.slice(this.prefix.length));
    });
  }

  _read(key) {
    try {
      const parsed = JSON.parse(localStorage.getItem(this.prefix + key) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  _write(key, arr) {
    try {
      localStorage.setItem(this.prefix + key, JSON.stringify(arr));
    } catch (err) {
      console.warn('[local] 저장 실패', err);
      toast('저장 공간이 가득 찼어요');
    }
    this.emit(key);
    this.channel?.postMessage({ key });
  }

  emit(key) {
    const subs = this.listeners.get(key);
    if (!subs) return;
    const value = this._read(key);
    for (const cb of subs) cb(value);
  }

  subscribe(key, cb) {
    if (!this.listeners.has(key)) this.listeners.set(key, new Set());
    this.listeners.get(key).add(cb);
    cb(this._read(key));
    return () => this.listeners.get(key)?.delete(cb);
  }

  async add(key, item) {
    const arr = this._read(key);
    arr.push(item);
    this._write(key, arr);
    return item;
  }

  async update(key, id, patch) {
    this._write(key, this._read(key).map((x) => (x.id === id ? { ...x, ...patch } : x)));
  }

  async remove(key, id) {
    this._write(key, this._read(key).filter((x) => x.id !== id));
  }
}

/* ───────────── 저장소: Firebase RTDB ───────────── */

class FirebaseStore {
  constructor(db, api, roomId) {
    this.db = db;
    this.api = api;
    this.roomId = roomId;
  }

  path(key) {
    return `rooms/${this.roomId}/${key}`;
  }

  subscribe(key, cb) {
    const { ref, onValue } = this.api;
    return onValue(
      ref(this.db, this.path(key)),
      (snap) => {
        const val = snap.val() || {};
        const arr = Object.entries(val)
          .map(([id, v]) => ({ id, ...(v && typeof v === 'object' ? v : {}) }))
          .sort((a, b) => (a.ts || 0) - (b.ts || 0));
        cb(arr);
      },
      (err) => {
        console.warn('[firebase] 수신 오류', key, err);
        const code = String((err && (err.code || err.message)) || '');
        if (/permission|PERMISSION_DENIED/i.test(code)) {
          showBanner(
            `<span>🔒</span><span><b>Firebase 읽기 권한이 없어 데이터를 불러오지 못했어요 (PERMISSION_DENIED).</b>${RULES_HINT}</span>`,
            true,
          );
        } else {
          toast('데이터를 불러오지 못했어요 — 연결을 확인해 주세요');
        }
        cb([]);
      },
    );
  }

  async add(key, item) {
    const { ref, push, set } = this.api;
    const { id, ...data } = item;
    void id;
    const node = push(ref(this.db, this.path(key)));
    await set(node, data);
    return { id: node.key, ...data };
  }

  async update(key, id, patch) {
    const { ref, update } = this.api;
    await update(ref(this.db, `${this.path(key)}/${id}`), patch);
  }

  async remove(key, id) {
    const { ref, remove } = this.api;
    await remove(ref(this.db, `${this.path(key)}/${id}`));
  }
}

/* ───────────── Firebase 초기화 ───────────── */

async function initFirebase() {
  const base = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}`;
  const [appMod, dbMod] = await Promise.all([
    import(`${base}/firebase-app.js`),
    import(`${base}/firebase-database.js`),
  ]);
  const app = appMod.initializeApp(firebaseConfig);
  const db = dbMod.getDatabase(app);
  dbMod.onValue(dbMod.ref(db, '.info/connected'), (snap) => {
    state.connected = snap.val() === true;
    renderConnPill();
  });
  return { store: new FirebaseStore(db, dbMod, ROOM.id), db, api: dbMod };
}

function renderConnPill() {
  const pill = $('#conn-pill');
  if (!pill) return;
  if (state.mode === 'local') {
    pill.textContent = '로컬 미리보기';
    pill.className = 'conn-pill local';
  } else if (state.connected === false) {
    pill.textContent = '연결 끊김 · 재연결 중';
    pill.className = 'conn-pill';
  } else {
    pill.textContent = '실시간 연결됨';
    pill.className = 'conn-pill live';
  }
  const foot = $('#foot-mode');
  if (foot) foot.textContent = state.mode === 'local' ? '로컬 미리보기' : 'Firebase 실시간';
}

let bannerTimer = null;
function showBanner(html, isError = false, autoHideMs = 0) {
  const banner = $('#banner');
  banner.innerHTML = html;
  banner.classList.toggle('err', isError);
  banner.hidden = false;
  clearTimeout(bannerTimer);
  if (autoHideMs) bannerTimer = setTimeout(() => { banner.hidden = true; }, autoHideMs);
}

const RULES_HINT =
  '<br>Firebase 콘솔 → Realtime Database → <b>규칙</b>에 README의 규칙 JSON을 붙여 넣고 <b>게시</b>해 주세요.';

/** 저장 실패 사유를 사람이 읽을 수 있는 문장으로 */
function errText(err) {
  const code = String((err && (err.code || err.message)) || '');
  if (/permission|PERMISSION_DENIED/i.test(code)) return 'Firebase 쓰기 권한이 없어요 — 규칙을 확인해 주세요';
  if (/network|unavailable|timeout/i.test(code)) return '네트워크가 불안정해요. 잠시 후 다시 시도해 주세요';
  return '저장에 실패했어요. 연결을 확인해 주세요.';
}

/* ───────────── 배지 선택 ───────────── */

function chipPicker(container, customInput, initial, onChange) {
  let current = initial || BADGES[0];

  const render = () => {
    container.innerHTML =
      BADGES.map(
        (b) =>
          `<button type="button" class="chip${current === b ? ' on' : ''}" data-badge="${esc(b)}">${esc(b)}</button>`,
      ).join('') +
      `<button type="button" class="chip${!BADGES.includes(current) ? ' on' : ''}" data-custom="1">직접 입력</button>`;
    if (BADGES.includes(current)) {
      customInput.hidden = true;
    } else {
      customInput.hidden = false;
      customInput.value = current;
    }
  };

  container.addEventListener('click', (e) => {
    const btn = e.target.closest('.chip');
    if (!btn) return;
    if (btn.dataset.custom) {
      customInput.hidden = false;
      customInput.value = BADGES.includes(current) ? '' : current;
      customInput.focus();
      return;
    }
    current = btn.dataset.badge;
    onChange(current);
    render();
  });

  customInput.addEventListener('input', () => {
    const v = customInput.value.trim().slice(0, 10);
    if (!v) return;
    current = v;
    onChange(current);
  });
  customInput.addEventListener('blur', () => {
    if (!customInput.value.trim()) {
      current = BADGES[0];
      onChange(current);
    }
    render();
  });

  const api = {
    get() {
      if (!customInput.hidden) {
        const v = customInput.value.trim().slice(0, 10);
        if (v) return v;
      }
      return current;
    },
    set(value) {
      current = value || BADGES[0];
      onChange(current);
      render();
    },
  };
  api.set(current);
  return api;
}

/* ───────────── 잠금 ───────────── */

async function checkPin(pin) {
  const value = String(pin || '').trim();
  if (!value) return false;
  if (ROOM.pinHash) {
    const hash = await sha256(value);
    return Boolean(hash) && hash === String(ROOM.pinHash).toLowerCase();
  }
  if (ROOM.pinPlain) return value === String(ROOM.pinPlain);
  return true;
}

function markUnlocked() {
  try { sessionStorage.setItem(SS_UNLOCK, JSON.stringify({ at: now() })); } catch { /* 무시 */ }
}

function isUnlocked() {
  try {
    const raw = sessionStorage.getItem(SS_UNLOCK);
    if (!raw) return false;
    const { at } = JSON.parse(raw);
    const ttl = (ROOM.unlockMinutes || 720) * 60 * 1000;
    if (now() - at > ttl) {
      sessionStorage.removeItem(SS_UNLOCK);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function loadProfile() {
  try {
    const p = JSON.parse(localStorage.getItem(LS_PROFILE) || '{}');
    if (p && p.name) state.profile = { name: String(p.name).slice(0, 16), badge: p.badge || BADGES[0] };
  } catch { /* 무시 */ }
}

function saveProfile() {
  try { localStorage.setItem(LS_PROFILE, JSON.stringify(state.profile)); } catch { /* 무시 */ }
}

/* ───────────── 앱 진입 ───────────── */

function stripPinParam() {
  const params = new URLSearchParams(location.search);
  if (!params.has('pin')) return;
  params.delete('pin');
  const qs = params.toString();
  history.replaceState(null, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`);
}

async function enterApp() {
  $('#lock').hidden = true;
  $('#app').hidden = false;
  stripPinParam();
  renderMe();
  renderConnPill();
  renderTaskAssignees();

  if (isFirebaseConfigured(firebaseConfig)) {
    try {
      const { store, db, api } = await initFirebase();
      state.store = store;
      state.db = db;
      state.dbApi = api;
      state.mode = 'firebase';
    } catch (err) {
      console.error('[firebase] 초기화 실패', err);
      state.store = new LocalStore(ROOM.id);
      state.mode = 'local';
      showBanner(
        `<span>⚠️</span><span><b>Firebase 연결에 실패해 로컬 모드로 전환했어요.</b><br>firebase-config.js 값을 확인해 주세요. (${esc(err?.message || err)})</span>`,
        true,
      );
    }
  } else {
    state.store = new LocalStore(ROOM.id);
    state.mode = 'local';
    showBanner(
      `<span>🧪</span><span><b>Firebase 연결 대기 중 — 현재 로컬 미리보기 모드</b><br>지금은 이 브라우저에만 저장됩니다. <code>firebase-config.js</code>에 Firebase 설정을 넣고 push 하면 자동으로 실시간 동기화로 바뀝니다.</span>`,
    );
  }

  if (state.mode === 'firebase') {
    showBanner(
      `<span>🟢</span><span><b>실시간 동기화 중</b> — 방 코드 <code>${esc(ROOM.id)}</code> · 어디서 열어도 같은 메모·할 일·링크가 보입니다.</span>`,
      false,
      4500,
    );
  }

  renderConnPill();
  $('#foot-room').textContent = `방 코드: ${ROOM.id}`;

  state.store.subscribe('messages', (list) => {
    const first = !state.loadedMessages;
    state.loadedMessages = true;
    state.data.messages = list;
    renderMessages(first);
    refreshBubble();
  });
  state.store.subscribe('tasks', (list) => {
    state.data.tasks = list;
    renderTasks();
  });
  state.store.subscribe('links', (list) => {
    state.data.links = list;
    renderLinks();
  });

  if (state.mode === 'firebase') startPresence();
  setupOffice();

  const params = new URLSearchParams(location.search);
  const wanted = params.get('tab') || location.hash.replace('#', '');
  if (['chat', 'tasks', 'links'].includes(wanted)) switchTab(wanted);

  setTimeout(() => scrollChatToBottom(true), 250);
}

/* ───────────── 오피스 맵 ↔ 접속자 동기화 ───────────── */

const PRESENCE_TTL = 90_000; // 90초 지나면 비활성으로 보고 맵에서 뺀다
const TAB_ZONE = { chat: 'meeting', tasks: 'tasks', links: 'links' };

function tabToZone(tab) {
  return TAB_ZONE[tab] || null;
}

function presencePayload() {
  const pos = state.office?.getSelf?.() || { x: 500, y: 596 };
  return {
    name: state.profile.name,
    role: state.profile.badge,
    badge: state.profile.badge, // 이전 버전 호환
    x: Math.round(pos.x),
    y: Math.round(pos.y),
    bubble: state.bubble || '',
    updatedAt: now(),
    ts: now(), // 이전 버전 호환
  };
}

function pushPresence() {
  if (state.mode !== 'firebase' || !state.myPresenceRef) return;
  state.dbApi.set(state.myPresenceRef, presencePayload()).catch(() => {});
}

function pushPresenceMove(x, y) {
  if (state.mode !== 'firebase' || !state.myPresenceRef) return;
  const t = now();
  if (t - state.lastPresenceAt < 300) return;
  state.lastPresenceAt = t;
  state.dbApi.update(state.myPresenceRef, { x, y, updatedAt: t }).catch(() => {});
}

async function startPresence() {
  if (state.mode !== 'firebase' || !state.dbApi) return;
  const { ref, set, onValue, onDisconnect, remove } = state.dbApi;
  const id = (state.presenceId = uid());
  const myRef = ref(state.db, `rooms/${ROOM.id}/presence/${id}`);
  state.myPresenceRef = myRef;

  await set(myRef, presencePayload()).catch(() => {});
  onDisconnect(myRef).remove().catch(() => {});
  setInterval(pushPresence, 30_000);
  window.addEventListener('pagehide', () => { remove(myRef).catch(() => {}); });

  onValue(ref(state.db, `rooms/${ROOM.id}/presence`), (snap) => {
    const val = snap.val() || {};
    const cutoff = now() - PRESENCE_TTL;
    const people = Object.entries(val)
      .filter(([pid, p]) => p && pid !== id && (p.updatedAt || p.ts || 0) > cutoff)
      .map(([pid, p]) => ({ id: pid, ...p }));
    state.data.presence = people;
    renderPresence();
    state.office?.setPlayers(people);
  });
}

function renderPresence() {
  const box = $('#presence');
  if (!box) return;
  if (state.mode !== 'firebase') {
    box.innerHTML = '';
    return;
  }
  const seen = new Set();
  const people = state.data.presence.filter((p) => {
    const k = `${p.name}|${p.badge}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  box.innerHTML = people
    .slice(0, 5)
    .map(
      (p) =>
        `<span class="p-face" style="background:${colorOf(p.badge)}" title="${esc(p.name)} (${esc(p.badge)})">${esc(initialOf(p.name))}</span>`,
    )
    .join('');
}

/* ───────────── 내 정보 ───────────── */

function renderMe() {
  const { name, badge } = state.profile;
  const av = $('#me-avatar');
  av.textContent = initialOf(name);
  av.style.background = colorOf(badge);
  $('#me-name').textContent = name || '이름 없음';
  const b = $('#me-badge');
  b.textContent = badge;
  b.style.background = `color-mix(in srgb, ${colorOf(badge)} 14%, white)`;
  b.style.color = colorOf(badge);
}

function openMeDialog() {
  $('#me-name-input').value = state.profile.name;
  pickers.me.set(state.profile.badge);
  $('#me-dialog').showModal();
}

function applyMeDialog() {
  const name = $('#me-name-input').value.trim().slice(0, 16);
  if (!name) return;
  const badge = pickers.me?.get() || state.profile.badge;
  state.profile = { name, badge: badge || BADGES[0] };
  saveProfile();
  renderMe();
  renderTaskAssignees();
  state.office?.setSelf({ name, role: state.profile.badge });
  refreshBubble();
  pushPresence();
  renderMessages(false);
  toast('내 정보를 저장했어요');
}

/* ───────────── 오피스 맵 ───────────── */

const ZONE_NAME = { chat: '회의실', tasks: '작업실', links: '자료실' };

function setupOffice() {
  const canvas = $('#office-canvas');
  if (!canvas || state.office) return;

  state.office = createOffice({
    canvas,
    onMove: (x, y) => pushPresenceMove(x, y),
    onZoneEnter: (zoneId) => {
      const tab = ZONE_TAB[zoneId];
      if (tab && tab !== state.tab) switchTab(tab, { fromMap: true });
    },
    onZoneClick: (zoneId) => {
      const tab = ZONE_TAB[zoneId];
      if (tab) switchTab(tab, { fromMap: true });
    },
  });

  // 내 자리(역할 책상)에서 시작
  const seat =
    DESK_SEATS.find((s) => s.name === state.profile.name) ||
    DESK_SEATS.find((s) => s.role === state.profile.badge);
  if (seat) state.office.teleport(seat.x, seat.y);

  state.office.setSelf({ name: state.profile.name, role: state.profile.badge });
  state.office.setActiveZone(tabToZone(state.tab));
  state.office.setPlayers(state.data.presence);
  refreshBubble();
  pushPresence();

  // 지도 접기/펼치기 (모바일에서 특히 유용)
  const pane = $('#office-pane');
  const btn = $('#office-toggle');
  if (!pane || !btn) return;
  if (localStorage.getItem('joffice.officeCollapsed') === '1') pane.classList.add('collapsed');
  const syncBtn = () => {
    const collapsed = pane.classList.contains('collapsed');
    btn.textContent = collapsed ? '펼치기' : '접기';
    btn.setAttribute('aria-expanded', String(!collapsed));
    btn.title = collapsed ? '지도 펼치기' : '지도 접기';
  };
  syncBtn();
  btn.addEventListener('click', () => {
    pane.classList.toggle('collapsed');
    const collapsed = pane.classList.contains('collapsed');
    localStorage.setItem('joffice.officeCollapsed', collapsed ? '1' : '0');
    syncBtn();
    state.office?.refresh();
  });
}

/* 내 말풍선: 마지막 내 메모, 없으면 지금 있는 존 */
function refreshBubble() {
  const mine = [...state.data.messages]
    .filter((m) => m.name === state.profile.name)
    .sort((a, b) => (b.ts || 0) - (a.ts || 0))[0];
  const text = String(mine ? mine.text : `${ZONE_NAME[state.tab] || '오피스'}에서 작업 중`).slice(0, 60);
  if (text === state.bubble) return;
  state.bubble = text;
  state.office?.setBubble(text);
  if (state.mode === 'firebase' && state.myPresenceRef) {
    state.dbApi.update(state.myPresenceRef, { bubble: text, updatedAt: now() }).catch(() => {});
  }
}

/* ───────────── 탭 ───────────── */

function switchTab(tab, opts = {}) {
  state.tab = tab;
  $$('.tab').forEach((t) => {
    const on = t.dataset.tab === tab;
    t.classList.toggle('active', on);
    t.setAttribute('aria-selected', String(on));
  });
  $$('.panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${tab}`));
  history.replaceState(null, '', `${location.pathname}${location.search}#${tab}`);
  state.office?.setActiveZone(tabToZone(tab));
  if (tab === 'chat') scrollChatToBottom(true);
  refreshBubble();
  if (opts.fromMap && window.innerWidth <= 900) {
    const panels = $('.panels');
    if (panels) {
      const y = panels.getBoundingClientRect().top + window.scrollY - 62;
      window.scrollTo({ top: y, behavior: 'smooth' });
    }
  }
}

function isNarrow() {
  return window.innerWidth <= 900;
}

function scrollChatToBottom(force = false) {
  // 모바일에서는 지도가 먼저 보이도록 자동 스크롤하지 않는다
  if (isNarrow()) return;
  const nearBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 260;
  if (force || nearBottom) requestAnimationFrame(() => window.scrollTo({ top: document.body.scrollHeight }));
}

/* ───────────── 채팅 · 메모 ───────────── */

function renderMessages(wasFirst = false) {
  const list = [...state.data.messages].sort((a, b) => (a.ts || 0) - (b.ts || 0));
  const pinned = list.filter((m) => m.pinned);

  const wrap = $('#pinned-wrap');
  const pinnedList = $('#pinned-list');
  if (pinned.length) {
    wrap.hidden = false;
    pinnedList.innerHTML = pinned
      .map(
        (m) => `
        <div class="pin-item">
          <span class="avatar" style="background:${colorOf(m.badge)};width:26px;height:26px;border-radius:8px;font-size:12px">${esc(initialOf(m.name))}</span>
          <div class="pin-text">${linkify(esc(m.text))}
            <div class="pin-meta">${esc(m.name)} · ${esc(m.badge)} · ${fmtTime(m.ts)}</div>
          </div>
          <button class="mini-btn" data-action="pin" data-id="${esc(m.id)}" title="고정 해제">📌</button>
        </div>`,
      )
      .join('');
  } else {
    wrap.hidden = true;
    pinnedList.innerHTML = '';
  }

  const feed = $('#messages');
  if (!list.length) {
    feed.innerHTML = `<div class="empty"><span class="big">💬</span>아직 메모가 없어요.<br>첫 번째 메모를 남겨 보세요.</div>`;
  } else {
    feed.innerHTML = list
      .map(
        (m) => `
        <article class="msg${m.pinned ? ' pinned' : ''}" data-id="${esc(m.id)}">
          <span class="avatar" style="background:${colorOf(m.badge)}">${esc(initialOf(m.name))}</span>
          <div class="msg-body">
            <div class="msg-head">
              <span class="msg-name">${esc(m.name)}</span>
              <span class="badge" style="background:color-mix(in srgb, ${colorOf(m.badge)} 13%, white);color:${colorOf(m.badge)}">${esc(m.badge)}</span>
              <span class="msg-time">${fmtTime(m.ts)}</span>
              ${m.pinned ? '<span class="msg-pin-mark" title="고정된 메모">📌</span>' : ''}
            </div>
            <div class="msg-text">${linkify(esc(m.text))}</div>
          </div>
          <div class="msg-actions">
            <button class="mini-btn" data-action="pin" data-id="${esc(m.id)}" title="${m.pinned ? '고정 해제' : '고정하기'}">${m.pinned ? '📍' : '📌'}</button>
            <button class="mini-btn danger" data-action="del" data-id="${esc(m.id)}" title="삭제">🗑</button>
          </div>
        </article>`,
      )
      .join('');
  }

  $('#chat-count').textContent = list.length ? String(list.length) : '';
  scrollChatToBottom(wasFirst);
}

async function sendMessage(text) {
  const value = String(text || '').trim();
  if (!value) return false;
  const item = {
    id: uid(),
    name: state.profile.name,
    badge: state.profile.badge,
    text: value.slice(0, 2000),
    ts: now(),
    pinned: false,
  };
  try {
    await state.store.add('messages', item);
  } catch (err) {
    console.error(err);
    toast(errText(err));
    return false;
  }
  scrollChatToBottom(true);
  return true;
}

/* ───────────── 할 일 ───────────── */

function renderTaskAssignees() {
  const sel = $('#task-assignee');
  if (!sel) return;
  sel.innerHTML =
    `<option value="">담당자 (나)</option>` +
    BADGES.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join('');
  sel.value = BADGES.includes(state.profile.badge) ? state.profile.badge : '';
}

function renderTasks() {
  const tasks = [...state.data.tasks].sort((a, b) => (a.ts || 0) - (b.ts || 0));
  for (const s of STATUSES) {
    const box = $(`#col-${s.id}`);
    if (!box) continue;
    const items = tasks.filter((t) => (t.status || 'todo') === s.id);
    box.innerHTML = items.length
      ? items.map(taskCard).join('')
      : `<div class="empty" style="padding:16px 10px;font-size:12px;border-radius:12px">비어 있어요</div>`;
    const counter = box.closest('.col')?.querySelector('.col-count');
    if (counter) counter.textContent = items.length ? String(items.length) : '';
  }
  const open = tasks.filter((t) => (t.status || 'todo') !== 'done').length;
  $('#task-count').textContent = open ? String(open) : '';
}

function taskCard(t) {
  const status = t.status || 'todo';
  const idx = STATUSES.findIndex((s) => s.id === status);
  const prev = STATUSES[idx - 1];
  const next = STATUSES[idx + 1];
  const who = t.assignee || t.by || '미정';
  return `
    <div class="task" data-id="${esc(t.id)}">
      <div class="task-top"><div class="task-title">${esc(t.title)}</div></div>
      <div class="task-meta">
        <span class="avatar" style="background:${colorOf(who)};width:20px;height:20px;border-radius:7px;font-size:10px">${esc(initialOf(who))}</span>
        <span class="who">${esc(who)}</span>
        <div class="task-ctl">
          ${prev ? `<button class="mini-btn" data-action="move" data-dir="-1" data-id="${esc(t.id)}" title="${prev.label}(으)로">◀</button>` : ''}
          ${next ? `<button class="mini-btn" data-action="move" data-dir="1" data-id="${esc(t.id)}" title="${next.label}(으)로">▶</button>` : ''}
          <button class="mini-btn danger" data-action="del" data-id="${esc(t.id)}" title="삭제">✕</button>
        </div>
      </div>
    </div>`;
}

async function addTask(title, assignee) {
  const value = String(title || '').trim();
  if (!value) return false;
  const item = {
    id: uid(),
    title: value.slice(0, 120),
    assignee: assignee || state.profile.badge,
    by: state.profile.badge,
    status: 'todo',
    ts: now(),
  };
  try {
    await state.store.add('tasks', item);
    return true;
  } catch (err) {
    toast(errText(err));
    return false;
  }
}

/* ───────────── 링크 ───────────── */

function renderLinks() {
  const all = [...state.data.links].sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const tags = [...new Set(all.map((l) => (l.tag || '').trim()).filter(Boolean))];

  const filterBox = $('#tag-filter');
  if (tags.length) {
    filterBox.hidden = false;
    filterBox.innerHTML =
      `<button class="chip${state.tagFilter ? '' : ' on'}" data-tag="">전체</button>` +
      tags
        .map(
          (tg) =>
            `<button class="chip${state.tagFilter === tg ? ' on' : ''}" data-tag="${esc(tg)}">#${esc(tg)}</button>`,
        )
        .join('');
  } else {
    filterBox.hidden = true;
    filterBox.innerHTML = '';
    state.tagFilter = null;
  }

  const shown = state.tagFilter ? all.filter((l) => (l.tag || '').trim() === state.tagFilter) : all;
  const box = $('#links');
  if (!shown.length) {
    box.innerHTML = `<div class="empty"><span class="big">🔗</span>${
      state.tagFilter ? `#${esc(state.tagFilter)} 태그의 링크가 없어요.` : '공유할 자료 링크를 추가해 보세요.'
    }</div>`;
  } else {
    box.innerHTML = shown
      .map((l) => {
        const url = safeUrl(l.url);
        const host = url ? hostOf(url) : String(l.url || '');
        return `
        <div class="link-card" data-id="${esc(l.id)}">
          <div class="link-head">
            <span class="link-fav">${esc(initialOf(host))}</span>
            <a class="link-title" href="${esc(url || '#')}" target="_blank" rel="noopener noreferrer">${esc(l.title)}</a>
            <button class="mini-btn danger" data-action="del" data-id="${esc(l.id)}" title="삭제">✕</button>
          </div>
          <div class="link-url">${esc(host)}</div>
          <div class="link-foot">
            ${l.tag ? `<span class="badge">#${esc(l.tag)}</span>` : ''}
            <span class="who">by ${esc(l.by || '미상')} · ${fmtTime(l.ts)}</span>
          </div>
        </div>`;
      })
      .join('');
  }
  $('#link-count').textContent = all.length ? String(all.length) : '';
}

async function addLink(title, url, tag) {
  const clean = safeUrl(url);
  if (!String(title || '').trim()) { toast('제목을 입력해 주세요'); return false; }
  if (!clean) { toast('http(s) 주소를 입력해 주세요'); return false; }
  const item = {
    id: uid(),
    title: String(title).trim().slice(0, 80),
    url: clean,
    tag: String(tag || '').trim().slice(0, 16),
    by: state.profile.badge,
    ts: now(),
  };
  try {
    await state.store.add('links', item);
    return true;
  } catch (err) {
    toast(errText(err));
    return false;
  }
}

/* ───────────── 이벤트 ───────────── */

async function onMessageAction(e) {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const id = btn.dataset.id;
  const msg = state.data.messages.find((m) => m.id === id);
  if (!msg) return;
  try {
    if (btn.dataset.action === 'pin') {
      await state.store.update('messages', id, { pinned: !msg.pinned });
    } else if (btn.dataset.action === 'del') {
      if (!confirm('이 메모를 삭제할까요?')) return;
      await state.store.remove('messages', id);
    }
  } catch (err) {
    toast(errText(err));
  }
}

function autoGrow(el) {
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
}

function bindEvents() {
  $$('.tab').forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.tab)));

  const chatForm = $('#chat-form');
  const chatInput = $('#chat-input');
  chatForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = chatInput.value;
    const ok = await sendMessage(text);
    if (ok) {
      chatInput.value = '';
      autoGrow(chatInput);
      chatInput.focus();
    }
  });
  chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      chatForm.requestSubmit();
    }
  });
  chatInput.addEventListener('input', () => autoGrow(chatInput));

  $('#messages').addEventListener('click', onMessageAction);
  $('#pinned-list').addEventListener('click', onMessageAction);

  $('#task-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const titleEl = $('#task-title');
    const assignee = $('#task-assignee').value;
    const done = await addTask(titleEl.value, assignee);
    if (done) titleEl.value = '';
    titleEl.focus();
  });

  $('.board').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    const task = state.data.tasks.find((t) => t.id === id);
    if (!task) return;
    if (btn.dataset.action === 'del') {
      if (!confirm('이 할 일을 삭제할까요?')) return;
      try { await state.store.remove('tasks', id); } catch (err) { toast(errText(err)); }
    } else if (btn.dataset.action === 'move') {
      const idx = STATUSES.findIndex((s) => s.id === (task.status || 'todo'));
      const nextIdx = Math.min(STATUSES.length - 1, Math.max(0, idx + Number(btn.dataset.dir)));
      try { await state.store.update('tasks', id, { status: STATUSES[nextIdx].id }); } catch (err) { toast(errText(err)); }
    }
  });

  $('#link-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const t = $('#link-title');
    const u = $('#link-url');
    const g = $('#link-tag');
    const ok = await addLink(t.value, u.value, g.value);
    if (ok) { t.value = ''; u.value = ''; g.value = ''; t.focus(); }
  });

  $('#tag-filter').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    state.tagFilter = chip.dataset.tag || null;
    renderLinks();
  });

  $('#links').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-action="del"]');
    if (!btn) return;
    if (!confirm('이 링크를 삭제할까요?')) return;
    try { await state.store.remove('links', btn.dataset.id); } catch (err) { toast(errText(err)); }
  });

  $('#me-btn').addEventListener('click', openMeDialog);
  $('#me-form').addEventListener('submit', (e) => {
    if (e.submitter && e.submitter.value === 'cancel') return;
    e.preventDefault();
    applyMeDialog();
    $('#me-dialog').close();
  });

  $('#lock-btn').addEventListener('click', () => {
    if (!confirm('비서실을 잠글까요? 다시 들어오려면 PIN이 필요해요.')) return;
    sessionStorage.removeItem(SS_UNLOCK);
    location.reload();
  });
}

/* ───────────── 부팅 ───────────── */

async function boot() {
  loadProfile();

  $('#lock-mode').textContent = isFirebaseConfigured(firebaseConfig)
    ? '실시간 동기화 모드'
    : '로컬 미리보기 모드';

  $('#name-input').value = state.profile.name || '';
  pickers.lock = chipPicker($('#badge-chips'), $('#custom-badge'), state.profile.badge, (b) => {
    state.profile.badge = b;
  });
  pickers.me = chipPicker($('#me-badge-chips'), $('#me-custom-badge'), state.profile.badge, () => {});

  const params = new URLSearchParams(location.search);
  const pinFromUrl = params.get('pin');

  if (pinFromUrl) {
    $('#pin-input').value = pinFromUrl;
    if (state.profile.name && (await checkPin(pinFromUrl))) {
      markUnlocked();
      enterApp();
      return;
    }
  }

  if (isUnlocked() && state.profile.name) {
    enterApp();
    return;
  }

  $('#lock-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#lock-error');
    const name = $('#name-input').value.trim();
    const pinValue = $('#pin-input').value;

    const fail = (msg) => {
      err.textContent = msg;
      err.hidden = false;
      $('#pin-input').focus();
      $('#pin-input').select();
    };

    if (!name) return fail('이름을 입력해 주세요.');
    if (!pinValue) return fail('PIN을 입력해 주세요.');

    const ok = await checkPin(pinValue);
    if (!ok) return fail('PIN이 맞지 않아요. 셋톡 방에서 확인해 주세요.');

    err.hidden = true;
    state.profile.name = name;
    saveProfile();
    markUnlocked();
    enterApp();
  });

  $('#pin-input').addEventListener('input', () => { $('#lock-error').hidden = true; });
}

bindEvents();
boot();
