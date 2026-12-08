/* ══════════════════════════════════════════════════════════════
   합동 비서실 — 사무실 지도 앱
   저장소: Firebase Realtime Database (설정 시) / localStorage (미설정 시)
   ══════════════════════════════════════════════════════════════ */

import {
  ROOM, BADGES, BADGE_COLORS, STATUSES, MENTION_MEMBERS, ALL_CALL_TOKENS,
  ALL_RESPONSE_MEMBERS, QUICK_TAGS, IMAGE_RULES, KNOWN_MEMBERS,
} from './config.js?v=13';   // v13: 첫 화면 복귀 버튼·캐시 버스팅
import { firebaseConfig, isFirebaseConfigured, FIREBASE_SDK_VERSION } from './firebase-config.js';
import { CODEX_SECRET_PATTERN, signCodexCall } from './codex-pairing.js';

/* ───────────── 방 정의 ───────────── */

const ROOMS = [
  { id: 'ceo',    emoji: '👑', label: '대표실', desc: '공지와 전체 현황',   left: '43.5%', top: '18%' },
  { id: 'chat',   emoji: '💬', label: '회의실', desc: '실시간 채팅·메모',   left: '76.5%', top: '46%' },
  { id: 'tasks',  emoji: '🗂', label: '작업실', desc: '할 일·담당자 보드', left: '23%',   top: '61%' },
  { id: 'links',  emoji: '🔗', label: '자료실', desc: '자료 링크 모음',     left: '76%',   top: '77%' },
  { id: 'lounge', emoji: '☕', label: '탕비실', desc: '접속자·한 줄 상태', left: '49.5%', top: '57%' },
];
const QUICK_ROOMS = ['ceo', 'chat', 'tasks', 'links'];
const ROOM_MAP = Object.fromEntries(ROOMS.map((r) => [r.id, r]));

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
function relTime(ts) {
  const diff = Math.max(0, now() - ts);
  if (diff < 60_000) return '방금';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}분 전`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}시간 전`;
  return fmtTime(ts);
}

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

/* ───────────── 작업 시간 순위: 날짜·시간 계산 (v12) ─────────────
   월 키는 브라우저 지역 시간 기준 'YYYY-MM'. 달 경계도 지역 시간 0시 기준입니다. */

const DAY_MS = 86_400_000;
const TASK_MAX_MS = 31 * DAY_MS;      // 한 할 일이 아무리 오래 열려 있어도 31일까지만 인정
const WORK_TICK_MS = 60_000;          // 접속 시간 누적 주기(1분)
const WORK_MAX_DELTA = WORK_TICK_MS * 3;
const LS_RANK_METRIC = 'joffice.rank.metric';

const RANK_METRICS = [
  { id: 'task',   label: '할 일 진행 시간', emoji: '🗂' },
  { id: 'active', label: '접속·활동 시간', emoji: '🟢' },
];
const RANK_NOTE = {
  task: "할 일이 '진행 중'이 된 때부터 '완료'까지 쌓인 시간이에요. 진행 중인 일은 지금까지 계속 더해집니다.",
  active: '접속해 있는 동안 1분마다 쌓이는 시간이에요. 창을 숨기면 멈추고, 그동안 보낸 메시지 수도 함께 셉니다.',
};

function monthKeyOf(ts = now()) {
  const d = new Date(Number(ts) || now());
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function monthRange(key) {
  const m = /^(\d{4})-(\d{1,2})$/.exec(String(key || ''));
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (!y || !mo || mo < 1 || mo > 12) return null;
  return {
    y,
    m: mo,
    start: new Date(y, mo - 1, 1, 0, 0, 0, 0).getTime(),
    end: new Date(y, mo, 1, 0, 0, 0, 0).getTime(),
    days: new Date(y, mo, 0).getDate(),
  };
}

const monthLabel = (key) => {
  const r = monthRange(key);
  return r ? `${r.y}년 ${r.m}월` : String(key || '');
};
const monthShort = (key) => {
  const r = monthRange(key);
  return r ? `${r.m}월` : String(key || '');
};
function shiftMonth(key, delta) {
  const r = monthRange(key);
  if (!r) return monthKeyOf(now());
  return monthKeyOf(new Date(r.y, r.m - 1 + delta, 1).getTime());
}

/** 41시간 17분 / 22분 / 0분 */
function fmtDur(ms) {
  const mins = Math.max(0, Math.round((Number(ms) || 0) / 60000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}시간 ${m}분` : `${m}분`;
}

/** 항상 'N시간 M분' 으로 보여 주는 형식 (title·스크린리더용) */
function fmtDurFull(ms) {
  const mins = Math.max(0, Math.round((Number(ms) || 0) / 60000));
  return `${Math.floor(mins / 60)}시간 ${mins % 60}분`;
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

/* ───────────── 멘션(@all · @이름) ─────────────
   사용자 글은 절대 innerHTML 로 넣지 않고, 텍스트 노드와 만든 요소로만 꾸밉니다. */

const MENTION_WORD = /[A-Za-z0-9가-힣_]/;
const RICH_RE = new RegExp(
  `https?:\\/\\/[^\\s<>"']+|@(?:${ALL_CALL_TOKENS.join('|')}|[A-Za-z0-9가-힣_]{1,20})|#[A-Za-z0-9가-힣_]{1,20}`,
  'gi',
);
const ALL_CALL_RE = new RegExp(`@(?:${ALL_CALL_TOKENS.join('|')})(?![A-Za-z0-9가-힣_])`, 'i');
const allCallText = (text) => ALL_CALL_RE.test(String(text ?? ''));
const isAllCallMessage = (message) => message.codexReply !== true && allCallText(message.text);

/* ── 주제 태그 (#블로그, #청년회 …) ── */
const TAG_RE = /#([A-Za-z0-9가-힣_]{1,20})/g;
function extractTags(text) {
  const out = [];
  for (const m of String(text ?? '').matchAll(TAG_RE)) out.push(m[1]);
  return out;
}
const hasTag = (text, tag) => extractTags(text).includes(tag);

/** createElement 헬퍼 — 자식에 문자열/노드 모두 허용 */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = String(value);
    else if (key === 'style') node.style.cssText = value;
    else node.setAttribute(key, String(value));
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

/**
 * 멘션·링크를 살린 텍스트 조각(DocumentFragment)을 만듭니다.
 * esc() + innerHTML 대신 노드로 만들어 XSS 여지가 없습니다.
 */
function richFragment(message) {
  const raw = String(message.text ?? '');
  const highlightAll = isAllCallMessage(message);
  const frag = document.createDocumentFragment();
  let last = 0;
  for (const match of raw.matchAll(RICH_RE)) {
    const token = match[0];
    const start = match.index ?? 0;
    if (token[0] === '@' && start > 0 && MENTION_WORD.test(raw[start - 1])) continue;
    if (token[0] === '#' && start > 0 && (MENTION_WORD.test(raw[start - 1]) || raw[start - 1] === '&')) continue;

    if (start > last) frag.append(raw.slice(last, start));

    if (token[0] === '@') {
      frag.append(el('span', { class: `mention${highlightAll && allCallText(token) ? ' all' : ''}`, text: token }));
    } else if (token[0] === '#') {
      frag.append(el('button', {
        class: 'tag-token',
        type: 'button',
        'data-tag': token.slice(1),
        title: `#${token.slice(1)} 메모만 보기`,
        text: token,
      }));
    } else {
      const clean = token.replace(/[.,;:!?)\]]+$/, '');
      const href = safeUrl(clean);
      if (href) {
        frag.append(el('a', { href, target: '_blank', rel: 'noopener noreferrer', text: clean }));
        if (token.length > clean.length) frag.append(token.slice(clean.length));
      } else {
        frag.append(token);
      }
    }
    last = start + token.length;
  }
  if (last < raw.length) frag.append(raw.slice(last));
  return frag;
}

/** @all 감지 + 강조 표시가 들어간 본문 */
function richText(message, className = 'rich') {
  const box = el('div', { class: className });
  box.append(richFragment(message));
  return box;
}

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
  }, 2400);
}

async function sha256(text) {
  if (!crypto?.subtle) return null;
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* ───────────── 내보내기(강퇴) · 복구 ─────────────
   저장 위치: rooms/{ROOM.id}/kicked/{safeKey} = { name, kickedBy, ts }
   Firebase RTDB 키에는 . $ # [ ] / 를 쓸 수 없어서 _ 로 바꿉니다. */

const KICK_BAD_KEY = /[.$#[\]/]/g;
const kickKey = (name) =>
  String(name ?? '').trim().slice(0, 40).replace(KICK_BAD_KEY, '_') || 'unknown';
const normName = (name) => String(name ?? '').trim().toLowerCase();

/** 이름이 내보내진 상태인지 (대소문자·앞뒤 공백 무시) */
function isKicked(name) {
  const key = normName(name);
  if (!key) return false;
  return state.data.kicked.some((k) => normName(k.name) === key);
}

/** 멤버(이름·멘션·배지)가 내보내진 상태인지 — 멘션 칩·@all 응답 칩 숨김 판정 */
function isMemberKicked(member) {
  return [member?.name, member?.mention, member?.label, member?.badge]
    .filter(Boolean)
    .some((v) => isKicked(v));
}

/** 지금 보여 줄 접속자 목록 (내보내진 사람은 숨김) */
const visiblePresence = () => state.data.presence.filter((p) => !isKicked(p.name));

/** 내보낸 멤버 기록 (최근순) */
const kickedList = () => [...state.data.kicked].sort((a, b) => (b.ts || 0) - (a.ts || 0));

/* ───────────── 상태 ───────────── */

const LS_PROFILE = 'joffice.profile';
const LS_SEEN = 'joffice.seen';
const LS_STATUS = 'joffice.status';
const LS_SOUND = 'joffice.sound';
const LS_CODEX_SECRET = `joffice.${ROOM.id}.codexPairingSecret`;
const SS_UNLOCK = `joffice.unlocked.${ROOM.id}`;
const BASE_TITLE = '🐙 합동 비서실';

const state = {
  profile: { name: '', badge: BADGES[0] },
  store: null,
  db: null,
  dbApi: null,
  myPresenceRef: null,
  presenceId: null,
  mode: 'local',
  connected: null,
  room: 'ceo',
  status: '',
  seen: {},
  tagFilter: null,          // 자료실 태그 필터
  chatTag: null,            // 회의실 주제 태그 필터
  replyTo: null,            // { id, name, snippet }
  attach: null,             // { dataUrl, w, h, bytes }
  soundOn: false,
  unread: 0,
  lastMsgTs: 0,
  lastTaskNotify: { key: '', at: 0 },
  data: { messages: [], tasks: [], links: [], presence: [], kicked: [] },
  loadedMessages: false,
  entered: false,           // 잠금을 풀고 본 화면에 들어온 상태
  amKicked: false,          // 내가 내보내진 상태

  /* v12: 작업 시간 순위 */
  workTime: {},             // workTime/{monthKey}/{safeKey} 구독값
  work: { sessionId: '', monthKey: '', acc: 0, msgs: 0, at: 0 },   // 내 접속 시간(세션 누적)
  workTimer: null,
  rank: { month: monthKeyOf(), metric: 'task' },   // 보고 있는 달 · 시간 기준
  rankTimer: null,
};

const pickers = {};

/* ───────────── 사진 첨부 · 압축 ─────────────
   고른 사진을 <canvas> 로 줄여 JPEG Data URL 로 바꿉니다.
   (최대 960px, 품질 0.72, 결과가 400KB 를 넘으면 거절) */

function readImageFile(file) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(String(file.type || ''))) {
      reject(new Error('이미지 파일만 첨부할 수 있어요'));
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('사진을 읽지 못했어요')); };
    img.src = url;
  });
}

function drawToJpeg(img, width, height, quality) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  return canvas.toDataURL('image/jpeg', quality);
}

async function compressImage(file) {
  const { img, url } = await readImageFile(file);
  try {
    const maxSide = IMAGE_RULES.maxSide;
    const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
    let width = Math.max(1, Math.round((img.width || 1) * scale));
    let height = Math.max(1, Math.round((img.height || 1) * scale));
    let quality = IMAGE_RULES.quality;
    let dataUrl = drawToJpeg(img, width, height, quality);

    // 400KB 를 넘으면 품질을 낮추고, 그래도 크면 한 번 더 줄입니다.
    while (dataUrl.length > IMAGE_RULES.maxBytes && quality > 0.4) {
      quality = Math.round((quality - 0.1) * 100) / 100;
      dataUrl = drawToJpeg(img, width, height, quality);
    }
    for (const limit of [640, 480]) {
      if (dataUrl.length <= IMAGE_RULES.maxBytes) break;
      const s = Math.min(1, limit / Math.max(width, height));
      width = Math.max(1, Math.round(width * s));
      height = Math.max(1, Math.round(height * s));
      dataUrl = drawToJpeg(img, width, height, quality);
    }
    if (dataUrl.length > IMAGE_RULES.maxBytes) {
      throw new Error('사진이 너무 커요 (압축 후 400KB 초과)');
    }
    return { dataUrl, w: width, h: height, bytes: dataUrl.length };
  } finally {
    URL.revokeObjectURL(url);
  }
}

const fmtBytes = (bytes) => (bytes >= 1024 * 1024
  ? `${(bytes / 1024 / 1024).toFixed(1)}MB`
  : `${Math.max(1, Math.round(bytes / 1024))}KB`);

let attachBusy = false;
async function attachFile(file) {
  if (attachBusy) return;
  attachBusy = true;
  document.body.classList.add('attaching');
  try {
    state.attach = await compressImage(file);
    renderAttachBar();
    toast('사진을 첨부했어요 — 보내기를 누르면 함께 전송됩니다');
  } catch (err) {
    state.attach = null;
    renderAttachBar();
    toast(err?.message || '사진을 첨부하지 못했어요');
  } finally {
    attachBusy = false;
    document.body.classList.remove('attaching');
  }
}

function renderAttachBar() {
  const bar = $('#attach-bar');
  if (!bar) return;
  const a = state.attach;
  bar.hidden = !a;
  if (!a) {
    const thumb = $('#attach-thumb');
    if (thumb) thumb.removeAttribute('src');
    return;
  }
  const thumb = $('#attach-thumb');
  if (thumb) thumb.src = a.dataUrl;
  const size = $('#attach-size');
  if (size) size.textContent = `${a.w}×${a.h} · ${fmtBytes(a.bytes)}`;
}

/* ───────────── 답장(인용) ───────────── */

function setReplyTo(m) {
  if (!m) return;
  const snippet = String(m.text || (m.imageData ? '📷 사진' : '')).replace(/\s+/g, ' ').trim().slice(0, 70);
  state.replyTo = { id: m.id, name: String(m.name || '').slice(0, 16), snippet };
  renderReplyBar();
  $('#chat-input')?.focus({ preventScroll: true });
}

function renderReplyBar() {
  const bar = $('#reply-bar');
  if (!bar) return;
  const r = state.replyTo;
  bar.hidden = !r;
  if (!r) return;
  const name = $('#reply-name');
  if (name) name.textContent = `↩ ${r.name}`;
  const snippet = $('#reply-snippet');
  if (snippet) snippet.textContent = r.snippet ? `"${r.snippet}"` : '';
}

function clearComposerExtras() {
  state.replyTo = null;
  state.attach = null;
  renderReplyBar();
  renderAttachBar();
}

function jumpToMessage(id) {
  if (!id) return;
  const find = () => $(`#messages .msg[data-id="${CSS.escape(String(id))}"]`);
  let target = find();
  if (!target && state.chatTag) {
    state.chatTag = null;
    renderChatTags();
    renderMessages(false);
    target = find();
  }
  if (!target) {
    toast('원본 메모를 찾지 못했어요 (삭제되었을 수 있어요)');
    return;
  }
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  target.classList.remove('quote-flash');
  void target.offsetWidth;
  target.classList.add('quote-flash');
  setTimeout(() => target.classList.remove('quote-flash'), 1800);
}

/* ───────────── 사진 크게 보기(라이트박스) ───────────── */

function openLightbox(src) {
  if (!IMAGE_RULES.validPrefix.test(String(src || ''))) {
    toast('사진을 열 수 없어요');
    return;
  }
  const box = $('#lightbox');
  const img = $('#lightbox-img');
  if (!box || !img) return;
  img.src = src;
  box.hidden = false;
  document.body.style.overflow = 'hidden';
}

function closeLightbox() {
  const box = $('#lightbox');
  if (!box || box.hidden) return;
  box.hidden = true;
  $('#lightbox-img')?.removeAttribute('src');
  const modal = $('#room-modal');
  if (!modal || modal.hidden) document.body.style.overflow = '';
}

/* ───────────── 알림 소리 (Web Audio) ───────────── */

let audioCtx = null;
function playChime() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    const t0 = audioCtx.currentTime;
    [880, 1174.66].forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = t0 + i * 0.13;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.1, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.55);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(start);
      osc.stop(start + 0.6);
    });
  } catch { /* 소리는 실패해도 그냥 넘어갑니다 */ }
}

function renderSoundBtn() {
  const btn = $('#sound-btn');
  if (!btn) return;
  btn.textContent = state.soundOn ? '🔔' : '🔕';
  btn.classList.toggle('on', state.soundOn);
  btn.setAttribute('aria-pressed', state.soundOn ? 'true' : 'false');
  btn.title = state.soundOn ? '알림 소리 끄기' : '알림 소리 켜기';
}

/* ───────────── 안 읽은 수 · 탭 제목 ───────────── */

function renderTitle() {
  document.title = state.unread > 0 ? `(${state.unread}) ${BASE_TITLE}` : BASE_TITLE;
}

function bumpUnread(count) {
  if (count <= 0) return;
  state.unread += count;
  renderTitle();
}

function clearUnread() {
  if (!state.unread) return;
  state.unread = 0;
  renderTitle();
}

const isMine = (m) => Boolean(m) && m.name === state.profile.name && m.badge === state.profile.badge;

/* ───────────── 주제 태그 필터 ───────────── */

function collectChatTags() {
  const set = new Set(QUICK_TAGS);
  for (const m of state.data.messages) for (const t of extractTags(m.text)) set.add(t);
  return [...set].slice(0, 14);
}

function renderChatTags() {
  const bar = $('#chat-tags');
  if (!bar) return;
  const tags = collectChatTags();
  bar.replaceChildren(
    el('button', {
      class: `tag-filter-chip${state.chatTag ? '' : ' on'}`,
      type: 'button',
      'data-tag': '',
      text: '전체',
    }),
    ...tags.map((t) =>
      el('button', {
        class: `tag-filter-chip${state.chatTag === t ? ' on' : ''}`,
        type: 'button',
        'data-tag': t,
        title: `#${t} 태그가 붙은 메모만 보기`,
        text: `#${t}`,
      }),
    ),
  );
}

function setChatTag(tag) {
  const next = tag || null;
  state.chatTag = next;
  renderChatTags();
  renderMessages(false);
  if (next) {
    const feed = $('#messages');
    if (feed) requestAnimationFrame(() => { feed.scrollTop = 0; });
  }
}

/* ───────────── 저장소: localStorage ───────────── */

class LocalStore {
  constructor(roomId) {
    this.prefix = `joffice.${roomId}.`;
    this.listeners = new Map();
    this.objListeners = new Map();
    this.channel = 'BroadcastChannel' in window ? new BroadcastChannel(`joffice:${roomId}`) : null;
    this.channel?.addEventListener('message', (e) => {
      const key = e.data?.key;
      if (key) { this.emit(key); this.emitObj(key); }
    });
    window.addEventListener('storage', (e) => {
      if (!e.key || !e.key.startsWith(this.prefix)) return;
      const key = e.key.slice(this.prefix.length);
      this.emit(key);
      this.emitObj(key);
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

  /* ── 내보내기 · 복구 (kicked: id = safeKey) ── */
  async kickMember(name, actor) {
    const id = kickKey(name);
    const arr = this._read('kicked').filter((x) => x.id !== id);
    arr.push({ id, name: String(name).trim(), kickedBy: String(actor || ''), ts: now() });
    this._write('kicked', arr);
    return true;
  }

  async restoreMember(name) {
    const id = kickKey(name);
    this._write('kicked', this._read('kicked').filter((x) => x.id !== id));
    return true;
  }

  /* ── 작업 시간 (v12) — workTime/{monthKey}/{safeKey}/sessions/{sessionId} ──
     월별 객체라 배열 전용인 _read/_write 대신 별도 객체 읽기·쓰기를 씁니다. */

  _readObj(key) {
    try {
      const v = JSON.parse(localStorage.getItem(this.prefix + key) || 'null');
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch {
      return {};
    }
  }

  emitObj(key) {
    const subs = this.objListeners.get(key);
    if (!subs) return;
    const value = this._readObj(key);
    for (const cb of subs) cb(value);
  }

  subscribeWorkTime(cb) {
    if (!this.objListeners.has('workTime')) this.objListeners.set('workTime', new Set());
    this.objListeners.get('workTime').add(cb);
    cb(this._readObj('workTime'));
    return () => this.objListeners.get('workTime')?.delete(cb);
  }

  async writeWork(monthKey, key, sessionId, patch = {}) {
    if (!monthKey || !key || !sessionId) return false;
    const all = this._readObj('workTime');
    const month = all[monthKey] && typeof all[monthKey] === 'object' ? all[monthKey] : {};
    const member = month[key] && typeof month[key] === 'object' ? month[key] : {};
    const sessions = member.sessions && typeof member.sessions === 'object' ? member.sessions : {};
    month[key] = {
      ...member,
      name: String(patch.name || member.name || '').slice(0, 40),
      badge: String(patch.badge || member.badge || '').slice(0, 20),
      updatedAt: now(),
      sessions: {
        ...sessions,
        [sessionId]: { ms: Math.round(Number(patch.ms) || 0), msgs: Math.max(0, Math.round(Number(patch.msgs) || 0)), at: Number(patch.at) || now() },
      },
    };
    all[monthKey] = month;
    try {
      localStorage.setItem(this.prefix + 'workTime', JSON.stringify(all));
    } catch (err) {
      console.warn('[local] 시간 기록 실패', err);
    }
    this.emitObj('workTime');
    this.channel?.postMessage({ key: 'workTime' });
    return true;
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
            `<span>🔒</span><span><b>Firebase 읽기 권한이 없어 데이터를 불러오지 못했어요 (PERMISSION_DENIED).</b><br>Firebase 콘솔 → Realtime Database → <b>규칙</b>에 README의 규칙 JSON을 붙여 넣고 <b>게시</b>해 주세요.</span>`,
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

  async addSignedChatMessage(item, signedCall) {
    const { ref, push, update } = this.api;
    const { id, ...data } = item;
    void id;
    const { key } = push(ref(this.db, this.path('messages')));
    await update(ref(this.db, `rooms/${this.roomId}`), {
      [`messages/${key}`]: { ...data, codexForwarded: true, codexCallId: signedCall.id },
      [`codexInbox/${key}`]: signedCall,
    });
  }

  async removeSignedChatMessage(id) {
    const { ref, update } = this.api;
    await update(ref(this.db, `rooms/${this.roomId}`), {
      [`messages/${id}`]: null,
      [`codexInbox/${id}`]: null,
    });
  }

  async update(key, id, patch) {
    const { ref, update } = this.api;
    await update(ref(this.db, `${this.path(key)}/${id}`), patch);
  }

  async remove(key, id) {
    const { ref, remove } = this.api;
    await remove(ref(this.db, `${this.path(key)}/${id}`));
  }

  /* ── 내보내기 · 복구 (kicked/{safeKey}) ── */
  async kickMember(name, actor) {
    const { ref, set } = this.api;
    const target = String(name || '').trim().slice(0, 40);
    if (!target) throw new Error('내보낼 이름이 없어요');
    await set(ref(this.db, `${this.path('kicked')}/${kickKey(target)}`), {
      name: target,
      kickedBy: String(actor || '').slice(0, 40),
      ts: now(),
    });
    return true;
  }

  async restoreMember(name) {
    const { ref, remove } = this.api;
    const target = String(name || '').trim();
    if (!target) return false;
    await remove(ref(this.db, `${this.path('kicked')}/${kickKey(target)}`));
    return true;
  }

  /* ── 작업 시간 (v12) — workTime/{monthKey}/{safeKey}/sessions/{sessionId} ──
     내 세션 잎만 절대값으로 쓰기 때문에 여러 탭·사람이 동시에 써도 덮어쓰지 않습니다. */
  subscribeWorkTime(cb) {
    const { ref, onValue } = this.api;
    return onValue(
      ref(this.db, this.path('workTime')),
      (snap) => {
        const val = snap.val() || {};
        cb(val && typeof val === 'object' ? val : {});
      },
      (err) => {
        console.warn('[firebase] 작업 시간 수신 오류', err);
        cb({});
      },
    );
  }

  async writeWork(monthKey, key, sessionId, patch = {}) {
    if (!monthKey || !key || !sessionId) return false;
    const { ref, update } = this.api;
    // 한 번의 update 로 멤버 노드와 내 세션 잎을 함께 씁니다(다중 경로 키).
    await update(ref(this.db, `${this.path('workTime')}/${monthKey}/${key}`), {
      name: String(patch.name || '').slice(0, 40),
      badge: String(patch.badge || '').slice(0, 20),
      updatedAt: now(),
      [`sessions/${sessionId}`]: {
        ms: Math.round(Number(patch.ms) || 0),
        msgs: Math.max(0, Math.round(Number(patch.msgs) || 0)),
        at: Number(patch.at) || now(),
      },
    });
    return true;
  }

  /** 이름(또는 배지)이 일치하는 접속자 자리(presence)를 지웁니다. */
  async prunePresence(names) {    const wanted = new Set((names || []).map(normName).filter(Boolean));
    if (!wanted.size) return 0;
    const { ref, remove } = this.api;
    const targets = state.data.presence.filter(
      (p) => wanted.has(normName(p.name)) || wanted.has(normName(p.badge)) || wanted.has(normName(p.role)),
    );
    let done = 0;
    await Promise.all(targets.map((p) => remove(ref(this.db, `${this.path('presence')}/${p.id}`))
      .then(() => { done += 1; })
      .catch((err) => console.warn('[presence] 자리 정리 실패', err))));
    return done;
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
  const pill = $('#map-conn');
  if (pill) {
    if (state.mode === 'local') {
      pill.textContent = '로컬 미리보기';
      pill.className = 'map-conn local';
    } else if (state.connected === false) {
      pill.textContent = '연결 재시도 중…';
      pill.className = 'map-conn local';
    } else {
      pill.textContent = '실시간 연결됨';
      pill.className = 'map-conn';
    }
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
  syncTopOffset();
  if (autoHideMs) {
    bannerTimer = setTimeout(() => {
      banner.hidden = true;
      syncTopOffset();
    }, autoHideMs);
  }
}

/** 배너가 뜨거나 화면이 작아져도 지도·채팅 패널이 헤더에 가리지 않게 상단 여백을 맞춥니다. */
function syncTopOffset() {
  const bar = $('.topbar');
  if (!bar) return;
  const h = Math.round(bar.getBoundingClientRect().height);
  document.documentElement.style.setProperty('--top-offset', `${h + 8}px`);
}

/** v13: 아이폰 키보드·사파리 툴바로 '보이는 화면'이 줄어도 방 시트가
    화면 위로 밀려 올라가 헤더(✕·← 첫 화면)가 사라지지 않도록 --vvh 를 맞춥니다. */
function syncViewport() {
  const vv = window.visualViewport;
  const h = vv ? vv.height : window.innerHeight;
  const top = vv ? vv.offsetTop : 0;
  if (!h) return;
  const root = document.documentElement;
  root.style.setProperty('--vvh', `${Math.round(h)}px`);
  root.style.setProperty('--vv-top', `${Math.round(top)}px`);
}

const RULES_HINT =
  '<br>Firebase 콘솔 → Realtime Database → <b>규칙</b>에 README의 규칙 JSON을 붙여 넣고 <b>게시</b>해 주세요.';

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
    state.status = localStorage.getItem(LS_STATUS) || '';
    state.seen = JSON.parse(localStorage.getItem(LS_SEEN) || '{}');
  } catch { /* 무시 */ }
}

function saveProfile() {
  try { localStorage.setItem(LS_PROFILE, JSON.stringify(state.profile)); } catch { /* 무시 */ }
}
function saveSeen() {
  try { localStorage.setItem(LS_SEEN, JSON.stringify(state.seen)); } catch { /* 무시 */ }
}

function stripPinParam() {
  const params = new URLSearchParams(location.search);
  if (!params.has('pin')) return;
  params.delete('pin');
  const qs = params.toString();
  history.replaceState(null, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`);
}

/* ───────────── 앱 진입 ───────────── */

async function enterApp() {
  state.entered = true;
  $('#lock').hidden = true;
  $('#app').hidden = false;
  stripPinParam();
  renderMe();
  renderTaskAssignees();
  buildPins();
  buildQuickbar();
  buildMentionBar();
  renderClock();
  setInterval(renderClock, 20_000);
  renderSoundBtn();
  renderReplyBar();
  renderAttachBar();
  renderChatTags();
  renderTitle();
  renderMapAvatars();
  syncTopOffset();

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
      `<span>🟢</span><span><b>실시간 동기화 중</b> — 방 코드 <code>${esc(ROOM.id)}</code> · 어디서 열어도 같은 공지·메모·할 일·링크가 보입니다.</span>`,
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
    renderCeo();
    renderPins();
  });
  state.store.subscribe('tasks', (list) => {
    state.data.tasks = list;
    renderTasks();
    renderCeo();
    renderPins();
  });
  state.store.subscribe('links', (list) => {
    state.data.links = list;
    renderLinks();
    renderCeo();
    renderPins();
  });
  state.store.subscribe('kicked', (list) => {
    const wasKicked = state.amKicked;
    state.data.kicked = list;
    renderKickedState();
    if (wasKicked && !state.amKicked) pushPresence();   // 복구되면 내 자리를 다시 알립니다
    renderLounge();
    renderCeo();
    renderPins();
    buildMentionBar();
    renderMessages(false);
  });

  if (typeof state.store.subscribeWorkTime === 'function') {
    state.store.subscribeWorkTime((val) => {
      state.workTime = val && typeof val === 'object' ? val : {};
      renderCeoRankMini();
      if (isRankOpen()) renderRank();
    });
  }

  if (state.mode === 'firebase') startPresence();
  startWorkClock();

  const params = new URLSearchParams(location.search);
  const wanted = params.get('room') || location.hash.replace('#', '');
  focusChat();
  if (ROOM_MAP[wanted] && wanted !== 'chat') openSheet(wanted);
  scrollChatToBottom(true);
}

/* ───────────── 접속자 (presence) ───────────── */

const PRESENCE_TTL = 90_000;

function presencePayload() {
  return {
    name: state.profile.name,
    role: state.profile.badge,
    badge: state.profile.badge,
    room: state.room,
    bubble: state.status || '',
    updatedAt: now(),
    ts: now(),
  };
}

function pushPresence() {
  if (state.mode !== 'firebase' || !state.myPresenceRef) return;
  if (state.amKicked) return;   // 내보내진 동안에는 접속자 자리를 다시 만들지 않습니다
  state.dbApi.set(state.myPresenceRef, presencePayload()).catch(() => {});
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
      .map(([pid, p]) => ({ id: pid, ...p }))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    state.data.presence = people;
    renderPins();
    renderLounge();
    renderCeo();
  });
}

/* ───────────── 작업 시간 기록 (v12) ─────────────
   내가 접속해 있는 동안 1분마다 내 세션 잎에 누적 시간을 적습니다.
   저장 위치: workTime/{monthKey}/{safeKey}/sessions/{sessionId} = { ms, msgs, at }
   · 세션 잎은 절대값이라 동시에 여러 탭·사람이 써도 서로 덮어쓰지 않습니다.
   · 자리를 비우면(창을 숨기면) 시간이 쌓이지 않고, 내보내진(kicked) 동안에도 멈춥니다.
   · 달이 바뀌면 새 세션으로 시작해 새 달 버킷에 기록합니다. */

function ensureWorkSession(at = now()) {
  const monthKey = monthKeyOf(at);
  if (!state.work.sessionId || state.work.monthKey !== monthKey) {
    state.work.sessionId = uid();
    state.work.monthKey = monthKey;
    state.work.acc = 0;
    state.work.msgs = 0;
    state.work.at = at;
  }
  return state.work;
}

async function writeWorkTick() {
  if (!state.store || typeof state.store.writeWork !== 'function') return false;
  const name = String(state.profile.name || '').trim();
  if (!name) return false;
  const w = ensureWorkSession();
  try {
    await state.store.writeWork(w.monthKey, kickKey(name), w.sessionId, {
      name,
      badge: state.profile.badge,
      ms: Math.round(w.acc),
      msgs: w.msgs,
      at: now(),
    });
    return true;
  } catch (err) {
    console.warn('[work] 시간 기록을 남기지 못했어요', err);
    return false;
  }
}

/** 지난 1분 남짓의 접속 시간을 쌓아 저장합니다. */
function flushWorkTime() {
  const t = now();
  const w = ensureWorkSession(t);
  const delta = Math.min(Math.max(0, t - (w.at || t)), WORK_MAX_DELTA);
  w.at = t;
  if (!state.entered || state.amKicked) return;
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
  w.acc += delta;
  writeWorkTick();
}

function startWorkClock() {
  if (state.workTimer) return;
  ensureWorkSession();
  state.work.at = now();
  state.workTimer = setInterval(flushWorkTime, WORK_TICK_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') state.work.at = now();
    else flushWorkTime();
  });
  window.addEventListener('pagehide', flushWorkTime);
  writeWorkTick();
}

/** 메시지를 보낼 때 활동 수도 함께 올립니다. */
function bumpWorkActivity(count = 1) {
  const w = ensureWorkSession();
  const t = now();
  const delta = Math.min(Math.max(0, t - (w.at || t)), WORK_MAX_DELTA);
  w.at = t;
  w.msgs += Math.max(0, count);
  if (state.entered && !state.amKicked && document.visibilityState === 'visible') w.acc += delta;
  writeWorkTick();
}

/* ───────────── 사무실 지도 · 핀 ───────────── */

function buildPins() {
  const box = $('#pins');
  if (!box) return;
  box.innerHTML = ROOMS.map(
    (r) => `
    <button class="pin" type="button" data-room="${r.id}" style="left:${r.left};top:${r.top}"
            aria-label="${esc(r.label)} 열기">
      <span>${r.emoji} ${esc(r.label)}</span>
      <span class="pin-count" data-count="${r.id}" hidden></span>
      <span class="pin-dot" data-dot="${r.id}"></span>
    </button>`,
  ).join('');
  box.addEventListener('click', (e) => {
    const btn = e.target.closest('.pin');
    if (!btn) return;
    openRoom(btn.dataset.room, { fromMap: true, focusInput: btn.dataset.room === 'chat' });
  });
}

function buildQuickbar() {
  const bar = $('#quickbar');
  if (!bar) return;
  bar.innerHTML = QUICK_ROOMS.map(
    (id) => `<button class="quick" type="button" data-room="${id}">${ROOM_MAP[id].emoji} ${ROOM_MAP[id].label}</button>`,
  ).join('');
  bar.addEventListener('click', (e) => {
    const btn = e.target.closest('.quick');
    if (!btn) return;
    openRoom(btn.dataset.room, { fromMap: true, focusInput: btn.dataset.room === 'chat' });
  });
}

/** 방별 최신 활동 시각 (읽음 표시용) */
function latestTs(room) {
  const d = state.data;
  if (room === 'ceo') return d.messages.filter((m) => m.pinned).reduce((a, m) => Math.max(a, m.ts || 0), 0);
  if (room === 'chat') return d.messages.reduce((a, m) => Math.max(a, m.ts || 0), 0);
  if (room === 'tasks') return d.tasks.reduce((a, m) => Math.max(a, m.ts || 0), 0);
  if (room === 'links') return d.links.reduce((a, m) => Math.max(a, m.ts || 0), 0);
  return 0;
}

function roomCount(room) {
  const d = state.data;
  if (room === 'ceo') return d.messages.filter((m) => m.pinned).length;
  if (room === 'chat') return d.messages.length;
  if (room === 'tasks') return d.tasks.filter((t) => (t.status || 'todo') !== 'done').length;
  if (room === 'links') return d.links.length;
  if (room === 'lounge') return visiblePresence().length + 1;
  return 0;
}

function peopleIn(room) {
  const others = visiblePresence().filter((p) => (p.room || '') === room).length;
  return others + (state.room === room ? 1 : 0);
}

function renderPins() {
  const online = visiblePresence().length + 1;
  const onlineEl = $('#online-count');
  if (onlineEl) onlineEl.textContent = String(online);

  ROOMS.forEach((r) => {
    const pin = $(`.pin[data-room="${r.id}"]`);
    if (!pin) return;
    pin.classList.toggle('active', state.room === r.id);

    const dot = $(`[data-dot="${r.id}"]`, pin);
    const occupied = peopleIn(r.id) > 0;
    const fresh = (latestTs(r.id) || 0) > (state.seen[r.id] || 0) && r.id !== state.room;
    if (dot) {
      dot.classList.toggle('on', occupied && !fresh);
      dot.classList.toggle('new', fresh);
    }

    const badge = $(`[data-count="${r.id}"]`, pin);
    const count = roomCount(r.id);
    if (badge) {
      badge.hidden = !count;
      badge.textContent = String(count);
    }
  });

  $$('.quick').forEach((q) => q.classList.toggle('active', q.dataset.room === state.room));
  renderMapAvatars();
}

/** 지도 위에 방마다 지금 있는 멤버 아바타 배지를 모아 보여 줍니다. */
function renderMapAvatars() {
  const box = $('#map-avatars');
  if (!box) return;

  const people = [
    { id: 'me', name: state.profile.name || '나', badge: state.profile.badge, room: state.room, me: true },
    ...visiblePresence(),
  ];
  const groups = new Map();
  for (const p of people) {
    const roomId = ROOM_MAP[p.room] ? p.room : 'chat';
    if (!groups.has(roomId)) groups.set(roomId, []);
    groups.get(roomId).push(p);
  }

  const frag = document.createDocumentFragment();
  for (const [roomId, list] of groups) {
    const room = ROOM_MAP[roomId];
    if (!room) continue;
    const shown = list.slice(0, 3);
    const extra = list.length - shown.length;
    frag.append(
      el('div', { class: 'map-avatars-group', style: `left:${room.left};top:${room.top}` },
        el('div', {
          class: 'map-avatars-inner',
          'data-room': roomId,
          title: `${room.emoji} ${room.label} · ${list.map((p) => p.name || '이름 없음').join(', ')}`,
        },
          ...shown.map((p) =>
            el('span', {
              class: `map-avatar${p.me ? ' me' : ''}`,
              style: `background:${colorOf(p.badge || p.role)}`,
              text: initialOf(p.name),
            }),
          ),
          extra > 0 ? el('span', { class: 'map-avatar more', text: `+${extra}` }) : null,
        ),
      ),
    );
  }
  box.replaceChildren(frag);
}

/* ───────────── 방 열기: 채팅은 상시, 나머지는 시트 ───────────── */

let sheetFocusTimer = null;

function focusChat(opts = {}) {
  clearTimeout(sheetFocusTimer);
  state.room = 'chat';
  setPresenceRoom('chat');
  renderPins();
  history.replaceState(null, '', `${location.pathname}${location.search}#chat`);
  const pane = $('#chat-pane');
  if (!pane) return;
  if (opts.fromMap) {
    const y = pane.getBoundingClientRect().top + window.scrollY - 70;
    if (window.innerWidth <= 900) window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
    pane.classList.remove('flash');
    void pane.offsetWidth;
    pane.classList.add('flash');
    setTimeout(() => pane.classList.remove('flash'), 1200);
  }
  const input = $('#chat-input');
  if (opts.focusInput) input?.focus({ preventScroll: true });
}

function setPresenceRoom(room) {
  if (state.mode === 'firebase' && state.myPresenceRef) {
    state.dbApi.update(state.myPresenceRef, { room, updatedAt: now() }).catch(() => {});
  }
}

function openSheet(roomId) {
  const room = ROOM_MAP[roomId];
  if (!room) return;
  state.room = roomId;

  $('#sheet-emoji').textContent = room.emoji;
  $('#sheet-title').textContent = room.label;
  $('#sheet-desc').textContent = room.desc;
  $$('.panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${roomId}`));
  history.replaceState(null, '', `${location.pathname}${location.search}#${roomId}`);

  state.seen[roomId] = Math.max(now(), latestTs(roomId));
  saveSeen();
  renderPins();
  if (roomId === 'lounge') renderLounge();
  if (roomId === 'ceo') renderCeo();
  setPresenceRoom(roomId);

  syncViewport();
  const modal = $('#room-modal');
  modal.hidden = false;
  document.body.style.overflow = 'hidden';
  const body = $('#room-modal .sheet-body');
  if (body) body.scrollTop = 0;
  clearTimeout(sheetFocusTimer);
  sheetFocusTimer = setTimeout(() => {
    if (!modal.hidden) $('#sheet-close')?.focus();
  }, 60);
}

/** 방을 닫고 사무실 지도(첫 화면)로 돌아갈 때 URL 의 방 해시도 지웁니다.
    해시가 남아 있으면 새로고침·재입장 때 다시 그 방부터 열려 첫 화면으로 돌아오지 못합니다. */
function clearRoomHash() {
  if (!location.hash) return;
  try {
    history.replaceState(null, '', `${location.pathname}${location.search}`);
  } catch { /* 파일 모드 등에서는 무시 */ }
}

function closeSheet(opts = {}) {
  const modal = $('#room-modal');
  clearTimeout(sheetFocusTimer);
  const wasOpen = modal && !modal.hidden;
  if (wasOpen) {
    modal.hidden = true;
    document.body.style.overflow = '';
    state.room = 'chat';
    setPresenceRoom('chat');
    renderPins();
  }
  clearRoomHash();
  if (opts.home) {
    const rank = $('#rank-modal');
    if (rank && !rank.hidden) closeRank();
    document.body.style.overflow = '';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  return wasOpen;
}

/** 대표실·탕비실 등 어느 방에서든 사무실 지도(첫 화면)로 확실하게 돌아갑니다. */
function goHome() {
  closeSheet({ home: true });
}

function openRoom(roomId, opts = {}) {
  closeSheet();
  if (roomId === 'chat') focusChat(opts);
  else openSheet(roomId);
}

/* ───────────── 내보내기 · 복구 동작 ───────────── */

const myLabel = () => state.profile.name || state.profile.badge || '대표실';

async function postRoomNotice(text) {
  try {
    await state.store.add('messages', {
      id: uid(),
      name: state.profile.name,
      badge: state.profile.badge,
      text,
      ts: now(),
      system: 'kick',
    });
  } catch (err) {
    console.warn('[kick] 알림을 남기지 못했어요', err);
  }
}

/** 대표실·탕비실의 내보내기 버튼 → 확인 후 강퇴 */
async function kickMember(target) {
  const name = String(target?.name || target?.mention || target?.label || '').trim().slice(0, 40);
  if (!name) return false;
  if (normName(name) === normName(state.profile.name)) {
    toast('자기 자신은 내보낼 수 없어요');
    return false;
  }
  if (isKicked(name)) {
    toast(`${name}님은 이미 내보낸 상태예요`);
    return false;
  }
  if (!confirm(`🚫 ${name}님을 방에서 내보낼까요?\n대표실에서 언제든 복구할 수 있어요.`)) return false;

  const actor = myLabel();
  try {
    await state.store.kickMember(name, actor);
    if (typeof state.store.prunePresence === 'function') {
      await state.store.prunePresence([name, target?.badge || name]);
    }
    await postRoomNotice(`🚫 [대표실] ${actor}님이 ${name}님을 방에서 내보냈습니다.`);
    if (normName(name) === normName(state.profile.name)) renderKickedState();
    toast(`${name}님을 내보냈어요 — 대표실에서 복구할 수 있어요`);
    return true;
  } catch (err) {
    console.error('[kick] 실패', err);
    toast(errText(err));
    return false;
  }
}

/** 대표실 '🚫 내보낸 멤버' 의 복구 버튼 */
async function restoreMember(target) {
  const name = String(target?.name || target?.label || '').trim();
  if (!name) return false;
  const actor = myLabel();
  try {
    await state.store.restoreMember(name);
    await postRoomNotice(`✅ [대표실] ${actor}님이 ${name}님의 입장을 다시 허용했습니다.`);
    if (normName(name) === normName(state.profile.name)) {
      renderKickedState();
      pushPresence();
    }
    toast(`${name}님의 입장을 다시 허용했어요`);
    return true;
  } catch (err) {
    console.error('[kick] 복구 실패', err);
    toast(errText(err));
    return false;
  }
}

/** 내가 내보내진 상태면 본 화면 대신 잠금 안내 화면을 보여 줍니다. */
function renderKickedState() {
  const out = isKicked(state.profile.name);
  state.amKicked = out;
  const screen = $('#kicked');
  if (!screen) return;
  const meta = $('#kicked-meta');

  if (out) {
    const mine = state.data.kicked.find((k) => normName(k.name) === normName(state.profile.name));
    if (meta) {
      meta.textContent = mine
        ? `${mine.kickedBy ? `${mine.kickedBy}님이 ` : ''}${fmtTime(mine.ts)}에 내보냈습니다`
        : '';
    }
    document.body.classList.add('kicked-out');
    $('#room-modal').hidden = true;
    const rank = $('#rank-modal');          // v12: 순위 창도 함께 닫습니다
    if (rank) rank.hidden = true;
    document.body.style.overflow = '';
    if (state.entered) $('#app').hidden = true;
    screen.hidden = false;
  } else {
    document.body.classList.remove('kicked-out');
    if (meta) meta.textContent = '';
    screen.hidden = true;
    if (state.entered) $('#app').hidden = false;
  }

  const input = $('#chat-input');
  if (input) input.disabled = out;
  for (const sel of ['#chat-form .send', '#ask-gemini-btn', '#attach-btn']) {
    const btn = $(sel);
    if (btn) btn.disabled = out;
  }
}

/** 멤버 관리 한 줄 (내보내기 / 복구) */
function memberRow(name, badge, action) {
  const kick = action === 'kick';
  return el('div', { class: `member-row${kick ? '' : ' muted-row'}` , 'data-name': name },
    el('span', {
      class: 'avatar',
      style: `background:${colorOf(badge || name)};width:26px;height:26px;border-radius:9px;font-size:12px`,
      text: initialOf(name),
    }),
    el('span', { class: 'm-name', text: name }),
    badge && badge !== name ? el('span', { class: 'm-badge', style: badgeStyle(badge), text: badge }) : null,
    el('button', {
      class: `btn tiny${kick ? ' danger-outline' : ''}`,
      type: 'button',
      'data-action': kick ? 'kick' : 'restore',
      'data-name': name,
      'data-badge': badge || name,
      text: kick ? '내보내기' : '복구',
    }),
  );
}

/** 내보낼 수 있는 멤버 = 접속 중인 다른 사람 + 알려진 AI 멤버 (중복·내보낸 사람 제외) */
function kickCandidates() {
  const rows = [];
  const seen = new Set();
  const push = (name, badge) => {
    const key = normName(name);
    if (!key || seen.has(key)) return;
    if (key === normName(state.profile.name)) return;
    if (isKicked(name)) return;
    seen.add(key);
    rows.push({ name, badge: badge || name });
  };
  for (const p of visiblePresence()) push(p.name, p.badge || p.role);
  for (const m of KNOWN_MEMBERS) push(m.name, m.badge);
  return rows;
}

function renderCeoMembers() {
  const list = $('#ceo-member-manage');
  if (list) {
    const rows = kickCandidates();
    list.replaceChildren(
      ...(rows.length
        ? rows.map((r) => memberRow(r.name, r.badge, 'kick'))
        : [el('div', { class: 'empty', style: 'padding:16px 10px', text: '내보낼 수 있는 다른 멤버가 없어요.' })]),
    );
    const count = $('#ceo-member-count');
    if (count) count.textContent = rows.length ? `${rows.length}명` : '';
  }

  const kickedBox = $('#ceo-kicked-list');
  if (kickedBox) {
    const rows = kickedList();
    kickedBox.replaceChildren(
      ...(rows.length
        ? rows.map((k) => el('div', { class: 'member-row', 'data-name': k.name },
            el('span', {
              class: 'avatar',
              style: `background:${colorOf(k.name)};width:26px;height:26px;border-radius:9px;font-size:12px`,
              text: '🚫',
            }),
            el('span', { class: 'm-name', text: k.name }),
            el('span', { class: 'm-meta', text: `${k.kickedBy || '—'} · ${fmtTime(k.ts)}` }),
            el('button', {
              class: 'btn tiny',
              type: 'button',
              'data-action': 'restore',
              'data-name': k.name,
              'data-badge': k.name,
              text: '복구',
            }),
          ))
        : [el('div', { class: 'empty', style: 'padding:16px 10px', text: '내보낸 멤버가 없어요.' })]),
    );
    const count = $('#ceo-kicked-count');
    if (count) count.textContent = rows.length ? `${rows.length}명` : '';
  }
}

/* ───────────── 작업 시간 순위 (v12) ─────────────
   두 가지 기준을 모두 계산해 토글합니다.
   1) task   : tasks 의 startedAt → completedAt (진행 중이면 지금까지). 달 경계에서 잘라 월별로 합칩니다.
   2) active : workTime/{monthKey}/{safeKey}/sessions 의 ms 합 + 보낸 메시지 수
   내보내진(kicked) 멤버는 두 기준 모두에서 제외되고, 복구되면 다시 나옵니다. */

/** 상태 전환 시 찍는 시각 — 진행 중이 된 때(startedAt)와 완료한 때(completedAt) */
function taskTimePatch(task, nextStatus) {
  const t = now();
  const prev = task?.status || 'todo';
  if (nextStatus === prev) return {};
  if (nextStatus === 'doing') {
    return { startedAt: t, completedAt: null };
  }
  if (nextStatus === 'done') {
    // startedAt 이 없는 예전 할 일은 만든 시각을 시작점으로 보고(과거 데이터 방어),
    // 그 사실을 startedAtInferred 로 남깁니다.
    const recorded = Number(task?.startedAt) || 0;
    return {
      startedAt: recorded || Number(task?.ts) || t,
      completedAt: t,
      startedAtInferred: recorded ? null : true,
    };
  }
  return { completedAt: null };
}

/** 달별·담당자별 할 일 시간·건수 */
function taskStatsFor(monthKey) {
  const out = new Map();
  const range = monthRange(monthKey);
  if (!range) return out;
  const tRef = now();

  for (const task of state.data.tasks || []) {
    const name = String(task.assignee || task.by || '').trim().slice(0, 40);
    if (!name) continue;
    const status = task.status || 'todo';
    const created = Number(task.ts) || 0;

    let s = 0;
    let e = 0;
    let counted = false;
    if (status === 'done') {
      e = Number(task.completedAt) || created || tRef;
      s = Number(task.startedAt) || created || e;
      counted = e >= range.start && e < range.end;          // 완료한 달에 1건
    } else if (status === 'doing') {
      s = Number(task.startedAt) || created || tRef;
      e = tRef;                                             // 지금까지 계속
      counted = s >= range.start && s < range.end;
    } else {
      counted = created >= range.start && created < range.end;   // 대기: 만든 달에 1건
    }

    const span = s && e > s ? Math.min(e - s, TASK_MAX_MS) : 0;
    const inside = span ? Math.max(0, Math.min(e, range.end) - Math.max(s, range.start)) : 0;
    if (!counted && !inside) continue;          // 이 달과 관계없는 할 일은 건너듭니다

    const key = normName(name);
    const rec = out.get(key) || { name, ms: 0, done: 0, doing: 0, todo: 0 };
    rec.ms += inside;
    if (status === 'done') rec.done += 1;
    else if (status === 'doing') rec.doing += 1;
    else rec.todo += 1;
    out.set(key, rec);
  }
  return out;
}

/** 달별·멤버별 접속·활동 기록 */
function activeStatsFor(monthKey) {
  const out = new Map();
  const bucket = state.workTime?.[monthKey];
  if (!bucket || typeof bucket !== 'object') return out;

  for (const [key, raw] of Object.entries(bucket)) {
    if (!raw || typeof raw !== 'object') continue;
    const name = String(raw.name || key || '').trim().slice(0, 40);
    if (!name) continue;
    let ms = Number(raw.activeMs) || 0;       // 옛 형식 호환
    let msgs = Number(raw.msgs) || 0;
    if (raw.sessions && typeof raw.sessions === 'object') {
      for (const s of Object.values(raw.sessions)) {
        ms += Number(s?.ms) || 0;
        msgs += Number(s?.msgs) || 0;
      }
    }
    out.set(normName(name), { name, ms, msgs });
  }

  // 내 세션은 아직 저장되기 전 몇십 초가 있을 수 있어 라이브 값으로 보정합니다.
  if (monthKey === state.work.monthKey && state.work.sessionId) {
    const myName = String(state.profile.name || '').trim();
    const key = normName(myName);
    if (key) {
      const rec = out.get(key) || { name: myName, ms: 0, msgs: 0 };
      const written = Number(bucket[kickKey(myName)]?.sessions?.[state.work.sessionId]?.ms) || 0;
      const delta = Math.max(0, (Number(state.work.acc) || 0) - written);
      out.set(key, { ...rec, ms: rec.ms + delta });
    }
  }
  return out;
}

/** 순위 목록 — 참여한 사람만(현재 달은 접속자·나 포함) */
function rankRows(monthKey, metric = state.rank.metric) {
  const tStats = taskStatsFor(monthKey);
  const aStats = activeStatsFor(monthKey);
  const rows = new Map();

  const touch = (rawName) => {
    const name = String(rawName || '').trim().slice(0, 40);
    if (!name) return null;
    if (isKicked(name)) return null;                    // 강퇴된 멤버는 순위에서 제외
    const key = normName(name);
    const cur = rows.get(key) || {
      key, name, taskMs: 0, activeMs: 0, msgs: 0, done: 0, doing: 0, todo: 0,
    };
    rows.set(key, cur);
    return cur;
  };

  for (const st of tStats.values()) {
    const rec = touch(st.name);
    if (!rec) continue;
    rec.taskMs += st.ms;
    rec.done += st.done;
    rec.doing += st.doing;
    rec.todo += st.todo;
  }
  for (const st of aStats.values()) {
    const rec = touch(st.name);
    if (!rec) continue;
    rec.activeMs += st.ms;
    rec.msgs += st.msgs;
  }

  // 이번 달에는 아직 시간이 0분이어도 접속 중인 사람·나를 보여 줍니다.
  if (monthKey === monthKeyOf(now())) {
    touch(state.profile.name);
    for (const p of visiblePresence()) touch(p.name);
  }

  const list = [...rows.values()].map((r) => ({
    ...r,
    ms: Math.max(0, Math.round(metric === 'active' ? r.activeMs : r.taskMs)),
  }));
  list.sort((a, b) => (b.ms - a.ms)
    || ((b.done + b.doing) - (a.done + a.doing))
    || a.name.localeCompare(b.name, 'ko'));
  return list;
}

const rankMedal = (i) => (i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : String(i + 1));

function rankFaceNode(row, size = 'md') {
  return el('div', {
    class: `rank-face rank-face-${size}`,
    style: `background:${colorOf(row.name)}`,
    'aria-hidden': 'true',
    text: initialOf(row.name),
  });
}

function rankChips(row, metric) {
  const chips = metric === 'active'
    ? [`메시지 ${row.msgs}건`, `완료 ${row.done}건`, `진행 ${row.doing}건`]
    : [`완료 ${row.done}건`, `진행 ${row.doing}건`, row.todo ? `대기 ${row.todo}건` : null];
  return el('div', { class: 'rank-chips' },
    ...chips.filter(Boolean).map((t) => el('span', { text: t })),
  );
}

function rankPeriodText(monthKey) {
  const range = monthRange(monthKey);
  if (!range) return '';
  const isCurrent = monthKey === monthKeyOf(now());
  return isCurrent
    ? `${range.m}월 1일부터 지금까지`
    : `${range.m}월 1일부터 ${range.m}월 ${range.days}일까지`;
}

function renderRankHero(rows, monthKey, metric) {
  const box = $('#rank-hero');
  if (!box) return;
  const isCurrent = monthKey === monthKeyOf(now());
  const top = rows[0] || null;
  const tag = `👑 ${isCurrent ? '이번 달' : monthShort(monthKey)} 1등`;

  if (!top) {
    box.replaceChildren(
      el('div', { class: 'rank-tag', text: tag }),
      el('div', { class: 'rank-empty', text: '이 달에는 아직 기록이 없어요.' }),
      el('div', { class: 'rank-sub', text: "작업실에서 할 일을 '진행 중'으로 옮기면 시간이 쌓입니다." }),
    );
    return;
  }
  box.replaceChildren(
    el('div', { class: 'rank-tag', text: tag }),
    rankFaceNode(top, 'lg'),
    el('div', { class: 'rank-name', text: top.name }),
    el('div', { class: 'rank-time', text: fmtDur(top.ms) }),
    el('div', { class: 'rank-sub', text: rankPeriodText(monthKey) }),
    rankChips(top, metric),
  );
}

function renderRankZero(rows, monthKey, metric) {
  const box = $('#rank-zero');
  if (!box) return;
  const isCurrent = monthKey === monthKeyOf(now());
  const tag = `🐢 ${isCurrent ? '이번 달' : monthShort(monthKey)} 꼴등`;
  const bottom = rows.length > 1 ? rows[rows.length - 1] : null;

  if (!bottom) {
    box.replaceChildren(
      el('div', { class: 'rank-tag', text: tag }),
      el('div', { class: 'rank-empty', text: '비교할 멤버가 아직 없어요.' }),
      el('div', { class: 'rank-sub', text: '두 사람 이상 기록이 쌓이면 가장 적게 일한 사람을 보여 드려요.' }),
    );
    return;
  }
  box.replaceChildren(
    el('div', { class: 'rank-tag', text: tag }),
    rankFaceNode(bottom, 'sm'),
    el('div', { class: 'rank-name', text: bottom.name }),
    el('div', { class: 'rank-time', text: fmtDur(bottom.ms) }),
    el('div', { class: 'rank-sub', text: `참여 기록이 있는 멤버 중 · 0분 포함` }),
    rankChips(bottom, metric),
  );
}

function renderRankList(rows, monthKey, metric) {
  const list = $('#rank-list');
  if (!list) return;
  const title = $('#rank-list-title');
  if (title) title.textContent = `⏱️ ${monthShort(monthKey)} 일한 시간 순위`;
  const note = $('#rank-note');
  if (note) note.textContent = RANK_NOTE[metric] || '';
  if (!rows.length) {
    list.replaceChildren(el('li', { class: 'rank-empty-row', text: '아직 순위가 없어요.' }));
    return;
  }
  const max = Math.max(...rows.map((r) => r.ms), 1);
  const meKey = normName(state.profile.name);
  list.replaceChildren(
    ...rows.map((row, i) => el('li', {
      class: `rank-row${row.key === meKey ? ' rank-row-me' : ''}`,
      'data-name': row.name,
      'data-ms': String(row.ms),
      'data-rank': String(i + 1),
    },
      el('span', { class: `rank-medal${i < 3 ? ' top' : ''}`, text: rankMedal(i) }),
      el('span', { class: 'rank-row-name', title: row.name, text: row.name }),
      el('span', { class: 'rank-bar' },
        el('i', {
          style: `width:${row.ms > 0 ? Math.max(3, Math.round((row.ms / max) * 100)) : 0}%;background:${colorOf(row.name)}`,
        }),
      ),
      el('span', { class: 'rank-row-time', title: fmtDurFull(row.ms), text: fmtDur(row.ms) }),
    )),
  );
}

function renderRankControls(rows, monthKey, metric) {
  const label = $('#rank-month-label');
  if (label) label.textContent = monthLabel(monthKey);
  const prev = $('#rank-prev');
  const next = $('#rank-next');
  const current = monthKeyOf(now());
  if (prev) prev.disabled = false;
  if (next) next.disabled = monthKey >= current;      // 앞으로의 달은 없음

  const box = $('#rank-metrics');
  if (box) {
    box.replaceChildren(
      ...RANK_METRICS.map((m) => el('button', {
        type: 'button',
        role: 'tab',
        class: m.id === metric ? 'on' : '',
        'data-metric': m.id,
        'aria-selected': m.id === metric ? 'true' : 'false',
        text: `${m.emoji} ${m.label}`,
      })),
    );
  }
  const desc = $('#rank-desc');
  if (desc) desc.textContent = `${rows.length}명 · ${RANK_METRICS.find((m) => m.id === metric)?.label || ''}`;
}

function renderRank() {
  const monthKey = monthRange(state.rank.month) ? state.rank.month : monthKeyOf(now());
  state.rank.month = monthKey;
  const metric = state.rank.metric === 'active' ? 'active' : 'task';
  const rows = rankRows(monthKey, metric);
  renderRankControls(rows, monthKey, metric);
  renderRankHero(rows, monthKey, metric);
  renderRankZero(rows, monthKey, metric);
  renderRankList(rows, monthKey, metric);
}

/** 대표실 카드 미리보기 — 이번 달 상위 3명 */
function renderCeoRankMini() {
  const box = $('#ceo-rank-mini');
  if (!box) return;
  const monthKey = monthKeyOf(now());
  const rows = rankRows(monthKey, state.rank.metric).slice(0, 3);
  const count = $('#ceo-rank-top');
  if (count) count.textContent = rows.length ? `${monthLabel(monthKey)}` : '';
  if (!rows.length) {
    box.replaceChildren(el('div', {
      class: 'rank-mini-empty',
      text: "이번 달 기록이 아직 없어요 — 작업실에서 할 일을 '진행 중'으로 옮기면 시간이 쌓입니다.",
    }));
    return;
  }
  box.replaceChildren(
    ...rows.map((row, i) => el('div', { class: 'rank-mini-row', 'data-name': row.name },
      el('span', { class: 'rank-medal', text: rankMedal(i) }),
      el('b', { text: row.name }),
      el('span', { class: 't', text: fmtDur(row.ms) }),
    )),
  );
}

function isRankOpen() {
  const modal = $('#rank-modal');
  return Boolean(modal) && !modal.hidden;
}

function openRank() {
  const modal = $('#rank-modal');
  if (!modal) return;
  renderRank();
  modal.hidden = false;
  document.body.style.overflow = 'hidden';
  $('#rank-close')?.focus?.();
  clearInterval(state.rankTimer);
  state.rankTimer = setInterval(() => { if (isRankOpen()) renderRank(); }, 30_000);   // 진행 중 시간 라이브
}

function closeRank() {
  const modal = $('#rank-modal');
  clearInterval(state.rankTimer);
  state.rankTimer = null;
  if (!modal || modal.hidden) return;
  modal.hidden = true;
  const sheet = $('#room-modal');
  document.body.style.overflow = sheet && !sheet.hidden ? 'hidden' : '';
}

/* ───────────── 대표실 ───────────── */

/* v13: 방 시트 안쪽 목록을 다시 그려도 스크롤이 맨 위로 튀지 않게 감쌈니다.
   (내보내기·복구 직후 화면이 갑자기 위로 올라가 길을 잃는 일을 막습니다) */
function keepSheetScroll(fn) {
  const modal = $('#room-modal');
  const body = modal ? $(`#room-modal .sheet-body`) : null;
  const open = !!(modal && !modal.hidden && body);
  const top = open ? body.scrollTop : 0;
  fn();
  if (open && body.scrollTop !== top) body.scrollTop = Math.min(top, Math.max(0, body.scrollHeight - body.clientHeight));
}

function renderCeo() {
  keepSheetScroll(renderCeoNow);
}

function renderCeoNow() {
  const d = state.data;
  const pinned = d.messages.filter((m) => m.pinned).sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const notices = $('#ceo-notices');
  if (notices) {
    if (pinned.length) {
      notices.replaceChildren(
        ...pinned.slice(0, 6).map((m) =>
          el('div', { class: `notice${isAllCallMessage(m) ? ' all-call' : ''}` },
            el('span', {
              class: 'avatar',
              style: `background:${colorOf(m.badge)};width:28px;height:28px;border-radius:9px;font-size:12px`,
              text: initialOf(m.name),
            }),
            el('div', { class: 'n-body' },
              richText(m, 'n-text'),
              el('div', { class: 'n-meta', text: `${m.name} · ${m.badge} · ${fmtTime(m.ts)}` }),
            ),
            el('button', { class: 'mini-btn', 'data-action': 'unpin', 'data-id': m.id, title: '공지 내리기', text: '📌' }),
          ),
        ),
      );
    } else {
      notices.replaceChildren(
        el('div', { class: 'empty', style: 'padding:20px 12px' },
          el('span', { class: 'big', text: '📌' }),
          '아직 공지가 없어요.',
          el('br'),
          '아래에 한 줄 남기면 여기에 고정됩니다.',
        ),
      );
    }
  }
  const count = $('#ceo-notice-count');
  if (count) count.textContent = pinned.length ? `${pinned.length}건` : '';

  const openTasks = d.tasks.filter((t) => (t.status || 'todo') !== 'done').length;
  const stats = $('#ceo-stats');
  if (stats) {
    const items = [
      ['💬', d.messages.length, '회의실 메모'],
      ['🗂', openTasks, '남은 할 일'],
      ['🔗', d.links.length, '자료 링크'],
      ['☕', visiblePresence().length + 1, '접속 중'],
    ];
    stats.innerHTML = items
      .map(
        ([emoji, value, label]) =>
          `<div class="stat"><span class="s-emoji">${emoji}</span><span class="s-text"><b>${value}</b><span>${label}</span></span></div>`,
      )
      .join('');
  }

  const acts = [];
  for (const m of d.messages) acts.push({ ts: m.ts || 0, emoji: '💬', text: `${m.name}: ${m.text}`, room: 'chat' });
  for (const t of d.tasks) acts.push({ ts: t.ts || 0, emoji: '🗂', text: `${t.assignee || t.by || ''} · ${t.title}`, room: 'tasks' });
  for (const l of d.links) acts.push({ ts: l.ts || 0, emoji: '🔗', text: `${l.title}`, room: 'links' });
  acts.sort((a, b) => b.ts - a.ts);
  const activity = $('#ceo-activity');
  if (activity) {
    activity.innerHTML = acts.length
      ? acts
          .slice(0, 6)
          .map(
            (a) =>
              `<li><span class="a-emoji">${a.emoji}</span><span class="a-text">${esc(a.text).slice(0, 80)}</span><span class="a-time">${relTime(a.ts)}</span></li>`,
          )
          .join('')
      : `<li><span class="a-emoji">✨</span><span class="a-text" style="color:var(--ink-faint)">아직 기록이 없어요. 회의실에서 첫 메모를 남겨 보세요.</span></li>`;
  }

  renderCeoMembers();
  renderCeoRankMini();
}

/* ───────────── 탕비실 ───────────── */

function renderLounge() {
  keepSheetScroll(renderLoungeNow);
}

function renderLoungeNow() {
  const box = $('#lounge-people');
  if (!box) return;
  const me = {
    id: 'me',
    name: state.profile.name,
    role: state.profile.badge,
    room: state.room,
    bubble: state.status,
    me: true,
  };
  const people = [me, ...visiblePresence()];
  const count = $('#lounge-count');
  if (count) count.textContent = `${people.length}명`;

  box.innerHTML = people
    .map((p) => {
      const room = ROOM_MAP[p.room];
      const canKick = !p.me && !isKicked(p.name);
      return `
      <div class="person${p.me ? ' me-person' : ''}" data-name="${esc(p.name)}">
        <span class="avatar" style="background:${colorOf(p.role || p.badge)}">${esc(initialOf(p.name))}</span>
        <div class="p-body">
          <div class="p-name">${esc(p.name)}${p.me ? ' (나)' : ''}
            <span class="badge" style="background:color-mix(in srgb, ${colorOf(p.role || p.badge)} 14%, white);color:${colorOf(p.role || p.badge)}">${esc(p.role || p.badge || '')}</span>
          </div>
          <div class="p-status">${p.bubble ? linkify(esc(p.bubble)) : '<span style="color:var(--ink-faint)">상태 메시지 없음</span>'}</div>
        </div>
        <span class="p-room">${room ? `${room.emoji} ${esc(room.label)}` : '—'}</span>
        ${canKick
          ? `<button class="btn tiny danger-outline kick-btn" type="button" data-action="kick"
                     data-name="${esc(p.name)}" data-badge="${esc(p.role || p.badge || p.name)}"
                     title="${esc(p.name)}님을 방에서 내보내기">내보내기</button>`
          : ''}
      </div>`;
    })
    .join('');

  const members = $('#lounge-members');
  if (members) {
    const rows = kickCandidates().filter(
      (r) => !people.some((p) => normName(p.name) === normName(r.name)),
    );
    members.replaceChildren(
      ...(rows.length
        ? rows.map((r) => memberRow(r.name, r.badge, 'kick'))
        : [el('div', { class: 'empty', style: 'padding:14px 10px', text: '지금은 모두 접속 중이거나 내보낸 상태예요.' })]),
    );
    const mCount = $('#lounge-member-count');
    if (mCount) mCount.textContent = rows.length ? `${rows.length}명` : '';
  }

  const input = $('#status-input');
  if (input && document.activeElement !== input) input.value = state.status || '';
}

/* ───────────── 시계 ───────────── */

function renderClock() {
  const d = new Date();
  const dateEl = $('#clock-date');
  const timeEl = $('#clock-time');
  if (dateEl) dateEl.textContent = `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEK[d.getDay()]})`;
  if (timeEl) timeEl.textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/* ───────────── 내 정보 ───────────── */

function renderMe() {
  const { name, badge } = state.profile;
  const av = $('#me-avatar');
  if (!av) return;
  av.textContent = initialOf(name);
  av.style.background = colorOf(badge);
  $('#me-name').textContent = name || '이름 없음';
  const b = $('#me-badge');
  b.textContent = badge;
  b.style.background = `color-mix(in srgb, ${colorOf(badge)} 16%, white)`;
  b.style.color = colorOf(badge);
}

function openMeDialog() {
  $('#me-name-input').value = state.profile.name;
  pickers.me.set(state.profile.badge);
  renderCodexPairing();
  $('#me-dialog').showModal();
}

function getCodexPairingSecret() {
  try {
    const secret = localStorage.getItem(LS_CODEX_SECRET) || '';
    return CODEX_SECRET_PATTERN.test(secret) ? secret : null;
  } catch {
    return null;
  }
}

function renderCodexPairing() {
  const enabled = state.mode === 'firebase';
  $('#codex-pairing').hidden = !enabled;
  if (!enabled) return;

  const paired = Boolean(getCodexPairingSecret());
  const canSign = Boolean(globalThis.crypto?.subtle && globalThis.crypto?.randomUUID);
  $('#codex-pairing-fields').hidden = paired || !canSign;
  $('#codex-pairing-remove').hidden = !paired;
  $('#codex-pairing-status').textContent = canSign
    ? (paired ? '이 브라우저에서 연결됨' : '연결 키는 이 브라우저에 저장됩니다.')
    : 'Codex 연결에는 HTTPS 또는 localhost가 필요합니다.';
}

function saveCodexPairing() {
  if (state.mode !== 'firebase') return;
  const input = $('#codex-pairing-key');
  const status = $('#codex-pairing-status');
  const secret = input.value.trim().toLowerCase();
  if (!CODEX_SECRET_PATTERN.test(secret)) {
    status.textContent = '0–9, a–f로 된 64자리 연결 키를 입력해 주세요.';
    input.focus();
    return;
  }
  try {
    localStorage.setItem(LS_CODEX_SECRET, secret);
  } catch {
    status.textContent = '이 브라우저에 연결 키를 저장할 수 없어요.';
    return;
  }
  input.value = '';
  renderCodexPairing();
  $('#codex-pairing-remove').focus();
}

function removeCodexPairing() {
  try {
    localStorage.removeItem(LS_CODEX_SECRET);
  } catch {
    $('#codex-pairing-status').textContent = '이 브라우저에서 연결 키를 지울 수 없어요.';
    return;
  }
  renderCodexPairing();
  $('#codex-pairing-key').focus();
}

function applyMeDialog() {
  const name = $('#me-name-input').value.trim().slice(0, 16);
  if (!name) return;
  const badge = pickers.me?.get() || state.profile.badge;
  const renamed = normName(name) !== normName(state.profile.name);
  if (renamed) flushWorkTime();            // 바뀌기 전 이름으로 지금까지의 시간을 먼저 남깁니다
  state.profile = { name, badge: badge || BADGES[0] };
  saveProfile();
  if (renamed) {                            // 새 이름은 새 세션으로 (이전 세션 기록은 그대로 유지)
    state.work.sessionId = '';
    state.work.acc = 0;
    state.work.msgs = 0;
    ensureWorkSession();
  }
  renderMe();
  renderTaskAssignees();
  renderLounge();
  pushPresence();
  renderMessages(false);
  toast('내 정보를 저장했어요');
}

/* ───────────── 채팅 · 메모 ───────────── */

function renderMessages(wasFirst = false) {
  const list = [...state.data.messages].sort((a, b) => (a.ts || 0) - (b.ts || 0));
  const pinned = list.filter((m) => m.pinned);

  const wrap = $('#pinned-wrap');
  const pinnedList = $('#pinned-list');
  if (pinned.length) {
    wrap.hidden = false;
    pinnedList.replaceChildren(...pinned.map(pinnedNode));
  } else {
    wrap.hidden = true;
    pinnedList.replaceChildren();
  }

  renderChatTags();

  // 새로 들어온 '남의' 메모 → 안 읽은 수·소리 알림
  const latest = list.reduce((a, m) => Math.max(a, m.ts || 0), 0);
  if (!wasFirst) {
    const incoming = list.filter((m) => (m.ts || 0) > state.lastMsgTs && !isMine(m));
    if (incoming.length) {
      const feedEl = $('#messages');
      const scrolledUp = feedEl
        ? feedEl.scrollHeight - feedEl.scrollTop - feedEl.clientHeight > 120
        : false;
      const away = document.hidden || document.visibilityState !== 'visible' || !document.hasFocus();
      if (away || scrolledUp) bumpUnread(incoming.length);
      if (state.soundOn) playChime();
    }
  }
  state.lastMsgTs = Math.max(state.lastMsgTs, latest);

  const shown = state.chatTag ? list.filter((m) => hasTag(m.text, state.chatTag)) : list;
  const feed = $('#messages');
  if (!shown.length) {
    feed.replaceChildren(
      state.chatTag
        ? el('div', { class: 'empty' },
            el('span', { class: 'big', text: `#${state.chatTag}` }),
            `#${state.chatTag} 태그가 붙은 메모가 없어요.`,
            el('br'),
            el('button', { class: 'btn ghost empty-btn', type: 'button', 'data-tag-clear': '1', text: '전체 메모 보기' }),
          )
        : el('div', { class: 'empty' },
            el('span', { class: 'big', text: '💬' }),
            '아직 메모가 없어요.',
            el('br'),
            '첫 번째 메모를 남겨 보세요.',
          ),
    );
  } else {
    feed.replaceChildren(...shown.map(messageNode));
  }

  scrollChatToBottom(wasFirst);
  if (document.visibilityState === 'visible') {
    const t = now();
    if (!state.seen.chat || t - state.seen.chat > 4000) {
      state.seen.chat = t;
      saveSeen();
      renderPins();
    }
  }
}

const badgeStyle = (badge) =>
  `background:color-mix(in srgb, ${colorOf(badge)} 14%, white);color:${colorOf(badge)}`;

/** 고정 메모(핀) 한 줄 */
function pinnedNode(m) {
  return el('div', { class: `pin-item${isAllCallMessage(m) ? ' all-call' : ''}` },
    el('span', {
      class: 'avatar',
      style: `background:${colorOf(m.badge)};width:26px;height:26px;border-radius:8px;font-size:12px`,
      text: initialOf(m.name),
    }),
    el('div', { class: 'pin-text' },
      richFragment(m),
      el('div', { class: 'pin-meta', text: `${m.name} · ${m.badge} · ${fmtTime(m.ts)}` }),
    ),
    el('button', { class: 'mini-btn', 'data-action': 'pin', 'data-id': m.id, title: '고정 해제', text: '📌' }),
  );
}

/** @all 메시지 아래 붙는 응답 현황 칩 (내보낸 멤버는 숨김) */
function responseStrip(m) {
  const responses = state.data.messages.filter((x) =>
    x.codexReply === true ? x.replyTo?.id === m.id : x.id !== m.id && (x.ts || 0) > (m.ts || 0),
  );
  const members = ALL_RESPONSE_MEMBERS.filter((mem) => !isMemberKicked(mem));
  const rows = members.map((mem) => ({
    label: mem.label,
    ok: responses.some((x) => x.badge === mem.badge || (x.name && x.name === mem.label)),
  }));
  const okCount = rows.filter((r) => r.ok).length;
  return el('div', { class: 'resp-strip', role: 'group', 'aria-label': '전체 호출 응답 현황' },
    el('span', { class: 'resp-title', text: `📢 응답 ${okCount}/${rows.length}` }),
    ...rows.map((r) =>
      el('span', {
        class: `resp-chip${r.ok ? ' ok' : ''}`,
        title: `${r.label} ${r.ok ? '응답함' : '아직 대기 중'}`,
      },
        el('span', { class: 'resp-ico', 'aria-hidden': 'true', text: r.ok ? '✅' : '⏳' }),
        el('span', { class: 'resp-name', text: r.label }),
      ),
    ),
  );
}

/** 회의실 메시지 한 개 */
function messageNode(m) {
  const allCall = isAllCallMessage(m);
  const system = Boolean(m.system);
  const systemKind = m.system === 'kick' ? 'kick' : 'task';;
  const systemLabel = systemKind === 'kick' ? '🚫 대표실 알림' : '🗂 작업실 알림';
  const systemIcon = systemKind === 'kick' ? '🚫' : '🗂';

  const head = el('div', { class: 'msg-head' },
    el('span', { class: 'msg-name', text: system ? systemLabel : m.name }),
    system ? null : el('span', { class: 'badge', style: badgeStyle(m.badge), text: m.badge }),
    el('span', { class: 'msg-time', text: fmtTime(m.ts) }),
    allCall ? el('span', { class: 'msg-all-pill', text: '📢 전체 호출' }) : null,
    m.pinned ? el('span', { class: 'msg-pin-mark', title: '고정된 메모', text: '📌' }) : null,
  );

  const body = el('div', { class: 'msg-body' }, head);

  // 답장(인용) 블록 — 누르면 원본으로 이동
  if (m.replyTo && (m.replyTo.name || m.replyTo.snippet)) {
    body.append(el('button', {
      class: 'quote-block',
      type: 'button',
      'data-jump': String(m.replyTo.id || ''),
      title: '원본 메모로 이동',
    },
      el('span', { class: 'quote-mark', 'aria-hidden': 'true', text: '↩' }),
      el('span', { class: 'quote-name', text: m.replyTo.name || '' }),
      el('span', { class: 'quote-text', text: String(m.replyTo.snippet || '') }),
    ));
  }

  if (m.text) body.append(richText(m, 'msg-text'));

  // 사진 — 반드시 data:image/... 형식만 <img src> 로 넣습니다.
  if (m.imageData) {
    if (IMAGE_RULES.validPrefix.test(String(m.imageData))) {
      body.append(el('button', {
        class: 'msg-img-wrap',
        type: 'button',
        'data-lightbox': '1',
        title: '사진 크게 보기',
      }, el('img', { class: 'msg-img', src: m.imageData, alt: '첨부 사진', loading: 'lazy' })));
    } else {
      body.append(el('div', { class: 'msg-img-bad', text: '📷 사진을 표시할 수 없어요' }));
    }
  }

  if (allCall) body.append(responseStrip(m));

  const article = el('article', {
    class: `msg${m.pinned ? ' pinned' : ''}${allCall ? ' all-call' : ''}${system ? ` system ${systemKind}` : ''}`,
    'data-id': m.id,
    'data-all': allCall ? '1' : null,
    'data-system': system ? '1' : null,
    'data-system-kind': system ? systemKind : null,
  },
    el('span', {
      class: `avatar${system ? ' sys' : ''}`,
      style: `background:${colorOf(m.badge)}`,
      text: system ? systemIcon : initialOf(m.name),
    }),
    body,
    el('div', { class: 'msg-actions' },
      system ? null : el('button', {
        class: 'mini-btn',
        'data-action': 'reply',
        'data-id': m.id,
        title: '답장',
        'aria-label': '답장',
        text: '↩',
      }),
      el('button', {
        class: 'mini-btn',
        'data-action': 'pin',
        'data-id': m.id,
        title: m.pinned ? '고정 해제' : '공지·고정하기',
        text: m.pinned ? '📍' : '📌',
      }),
      el('button', { class: 'mini-btn danger', 'data-action': 'del', 'data-id': m.id, title: '삭제', text: '🗑' }),
    ),
  );
  return article;
}

async function sendMessage(text, {
  pinned = false,
  image = undefined,
  name = state.profile.name,
  badge = state.profile.badge,
  consume = true,
  forwardToCodex = false,
} = {}) {
  if (state.amKicked) {
    toast('방에서 내보내진 상태예요 — 대표실에서 복구할 수 있어요');
    return false;
  }
  const value = String(text || '').trim();
  // image 를 명시하면 그것만 쓰고(제미나이 답변 등), 아니면 입력창에 붙인 사진을 쓸니다.
  const rawImage = image === undefined ? (state.attach?.dataUrl ?? null) : image;
  const attach = rawImage && IMAGE_RULES.validPrefix.test(String(rawImage)) ? rawImage : null;
  if (!value && !attach) return false;

  const item = {
    id: uid(),
    name,
    badge,
    text: value.slice(0, 2000),
    ts: now(),
    pinned,
  };
  if (attach) item.imageData = attach;
  if (state.replyTo) item.replyTo = { ...state.replyTo };

  const pairingSecret = forwardToCodex && state.mode === 'firebase' && allCallText(item.text)
    ? getCodexPairingSecret()
    : null;
  try {
    if (pairingSecret) {
      const signedCall = await signCodexCall(ROOM.id, item, pairingSecret);
      await state.store.addSignedChatMessage(item, signedCall);
    } else {
      await state.store.add('messages', item);
    }
  } catch (err) {
    console.error(err);
    toast(pairingSecret ? 'Codex로 전체 호출을 보내지 못했어요. 연결 상태를 확인해 주세요.' : errText(err));
    return false;
  }
  if (consume) clearComposerExtras();
  bumpWorkActivity(1);                     // v12: 보낸 메시지 수 → 접속·활동 시간 기록에 함께
  if (state.room === 'chat') scrollChatToBottom(true);
  return true;
}

async function sendChatMessage(text) {
  const prompt = String(text || '').trim();
  const hasImage = Boolean(state.attach);
  if (state.amKicked) {
    toast('방에서 내보내진 상태예요 — 대표실에서 복구할 수 있어요');
    renderKickedState();
    return false;
  }
  if (!prompt && !hasImage) return false;   // 사진만 보내는 것도 허용
  if (prompt.length > 2000) {
    toast('메시지는 2,000자까지 보낼 수 있어요');
    return false;
  }
  // (Gemini 연동은 커밋 2bb5f48 에서 비용 때문에 꺼 두었습니다. 다시 켜면 이 자리에서 isKicked('제미나이') 를 먼저 확인하세요.)
  return sendMessage(prompt, { forwardToCodex: true });
}

/* ───────────── 빠른 호출 칩 (@all · @이름) ───────────── */

function buildMentionBar() {
  const box = $('#mention-members');
  if (!box) return;
  const members = MENTION_MEMBERS.filter((m) => !isMemberKicked(m));
  box.replaceChildren(
    ...members.map((m) =>
      el('button', {
        class: 'mention-chip',
        type: 'button',
        'data-mention': m.mention,
        title: `@${m.mention} 호출`,
        text: `@${m.mention}`,
      }),
    ),
  );
  const bar = $('#mention-bar');
  if (bar) bar.classList.toggle('all-kicked', members.length === 0);
}

/** @all / @이름 토큰이 이미 들어 있는지 */
function hasMentionToken(value, token) {
  const word = token.replace(/^@/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`@${word}(?![A-Za-z0-9가-힣_])`, 'i').test(value);
}

/** 입력창 커서 자리에 호출어를 넣고 포커스합니다. */
function insertMention(name) {
  const input = $('#chat-input');
  if (!input) return;
  const token = `@${name}`;
  const value = input.value;

  if (hasMentionToken(value, token)) {
    input.focus();
    toast(`이미 ${token} 이(가) 들어 있어요`);
    return;
  }

  const focused = document.activeElement === input;
  let start = focused ? (input.selectionStart ?? value.length) : value.length;
  let end = focused ? (input.selectionEnd ?? value.length) : value.length;
  if (start > value.length) start = value.length;
  if (end > value.length) end = value.length;

  const before = value.slice(0, start);
  const needsSpace = before.length > 0 && !/\s$/.test(before);
  const snippet = `${needsSpace ? ' ' : ''}${token} `;

  if (typeof input.setRangeText === 'function') {
    input.setRangeText(snippet, start, end, 'end');
  } else {
    input.value = `${before}${snippet}${value.slice(end)}`;
  }

  autoGrow(input);
  input.focus();
  const pos = (start + snippet.length);
  try { input.setSelectionRange(pos, pos); } catch { /* 무시 */ }
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function bindMentionBar() {
  const bar = $('#mention-bar');
  if (!bar) return;
  // 버튼을 눌러도 입력창 커서·선택이 유지되도록 기본 포커스 이동을 막습니다.
  bar.addEventListener('mousedown', (e) => {
    if (e.target.closest('.mention-chip')) e.preventDefault();
  });
  bar.addEventListener('click', (e) => {
    const chip = e.target.closest('.mention-chip');
    if (!chip) return;
    insertMention(chip.dataset.mention || '');
  });
}

/* ───────────── 할 일 ───────────── */

function renderTaskAssignees() {
  const sel = $('#task-assignee');
  if (!sel) return;
  sel.innerHTML =
    `<option value="">담당자 (나)</option>` + BADGES.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join('');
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
      : `<div class="empty" style="padding:14px 8px;font-size:11.5px;border-radius:12px">비어 있어요</div>`;
    const counter = box.closest('.col')?.querySelector('.col-count');
    if (counter) counter.textContent = items.length ? String(items.length) : '';
  }
}

function taskCard(t) {
  const status = t.status || 'todo';
  const idx = STATUSES.findIndex((s) => s.id === status);
  const prev = STATUSES[idx - 1];
  const next = STATUSES[idx + 1];
  const who = t.assignee || t.by || '미정';
  return `
    <div class="task" data-id="${esc(t.id)}">
      <div class="task-title">${esc(t.title)}</div>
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
    await notifyTask('add', item);
    return true;
  } catch (err) {
    toast(errText(err));
    return false;
  }
}

/**
 * 작업실의 추가·이동을 회의실에 시스템 메시지로 알립니다.
 * 구독 콜백이 아니라 '직접 UI 조작'에서만 불리므로 되풀이 신호가 생기지 않고,
 * 짧은 시간 안에 같은 동작이 두 번 들어오면 한 번만 남깁니다.
 */
async function notifyTask(action, task) {
  if (!task || !task.id) return;
  const key = `${action}:${task.id}:${task.status || 'todo'}`;
  const at = now();
  if (state.lastTaskNotify.key === key && at - state.lastTaskNotify.at < 1500) return;
  state.lastTaskNotify = { key, at };

  const who = state.profile.badge || state.profile.name || '누군가';
  const title = `"${String(task.title || '').trim().slice(0, 120)}"`;
  const label = STATUSES.find((s) => s.id === task.status)?.label || task.status || '대기';
  const text = action === 'add'
    ? `🗂 [작업실] ${who}: ${title} 추가`
    : `🗂 [작업실] ${who}: ${title} → ${label}`;

  try {
    await state.store.add('messages', {
      id: uid(),
      name: state.profile.name,
      badge: state.profile.badge,
      text,
      ts: now(),
      system: 'task',
    });
  } catch (err) {
    console.warn('[tasks] 알림을 남기지 못했어요', err);
  }
}

/* ───────────── 자료실 ───────────── */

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

/* ───────────── 스크롤 · 백업 ───────────── */

function scrollChatToBottom(force = false) {
  const feed = $('#messages');
  if (!feed) return;
  const nearBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 180;
  if (force || nearBottom) {
    requestAnimationFrame(() => { feed.scrollTop = feed.scrollHeight; });
  }
}

function downloadBackup() {
  const payload = {
    app: '합동 비서실',
    roomId: ROOM.id,
    exportedAt: new Date().toISOString(),
    messages: state.data.messages,
    tasks: state.data.tasks,
    links: state.data.links,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  a.href = url;
  a.download = `joint-office-backup-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('백업 파일을 내려받았어요');
}

/* ───────────── 이벤트 ───────────── */

async function onMessageAction(e) {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const id = btn.dataset.id;
  const msg = state.data.messages.find((m) => m.id === id);
  if (!msg) return;
  try {
    if (btn.dataset.action === 'pin' || btn.dataset.action === 'unpin') {
      await state.store.update('messages', id, { pinned: !msg.pinned });
    } else if (btn.dataset.action === 'reply') {
      setReplyTo(msg);
    } else if (btn.dataset.action === 'del') {
      if (!confirm('이 메모를 삭제할까요?')) return;
      if (state.mode === 'firebase' && msg.codexForwarded === true) {
        await state.store.removeSignedChatMessage(id);
      } else {
        await state.store.remove('messages', id);
      }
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
  const chatForm = $('#chat-form');
  const chatInput = $('#chat-input');
  const sendButton = chatForm.querySelector('button[type="submit"]');
  let chatSendInProgress = false;
  chatForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (chatSendInProgress) return;
    chatSendInProgress = true;
    sendButton.disabled = true;
    try {
      const ok = await sendChatMessage(chatInput.value);
      if (ok) {
        chatInput.value = '';
        autoGrow(chatInput);
      }
    } finally {
      chatSendInProgress = false;
      sendButton.disabled = false;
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
  $('#ceo-notices').addEventListener('click', onMessageAction);
  bindMentionBar();

  /* ── 주제 태그: 필터 바 + 본문 안 #태그 클릭 ── */
  $('#chat-tags').addEventListener('click', (e) => {
    const chip = e.target.closest('.tag-filter-chip');
    if (!chip) return;
    setChatTag(chip.dataset.tag || null);
  });
  document.addEventListener('click', (e) => {
    const token = e.target.closest('.tag-token');
    if (!token) return;
    e.preventDefault();
    setChatTag(token.dataset.tag || null);
    const pane = $('#chat-pane');
    if (pane && window.innerWidth <= 900) pane.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  /* ── 답장 · 인용 · 사진 크게 보기 ── */
  $('#messages').addEventListener('click', (e) => {
    const clear = e.target.closest('[data-tag-clear]');
    if (clear) { e.preventDefault(); setChatTag(null); return; }
    const jump = e.target.closest('[data-jump]');
    if (jump) { e.preventDefault(); jumpToMessage(jump.dataset.jump); return; }
    const shot = e.target.closest('.msg-img-wrap');
    if (shot) {
      e.preventDefault();
      openLightbox($('.msg-img', shot)?.getAttribute('src'));
    }
  });
  document.addEventListener('click', (e) => {
    const quote = e.target.closest('[data-jump]');
    if (!quote || !quote.dataset.jump) return;
    if (e.target.closest('#messages')) return; // 위 핸들러가 처리
    e.preventDefault();
    jumpToMessage(quote.dataset.jump);
  });

  /* ── 사진 첨부: 버튼 · 붙여넣기 · 끌어다 놓기 ── */
  $('#attach-btn').addEventListener('click', () => $('#file-input').click());
  $('#file-input').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (file) attachFile(file);
  });
  $('#reply-cancel').addEventListener('click', () => { state.replyTo = null; renderReplyBar(); });
  $('#attach-cancel').addEventListener('click', () => { state.attach = null; renderAttachBar(); });

  const pane = $('#chat-pane');
  const dropHint = $('#drop-hint');
  const hasFiles = (e) => Boolean(e.dataTransfer && [...e.dataTransfer.types].includes('Files'));

  pane.addEventListener('paste', (e) => {
    const items = [...((e.clipboardData && e.clipboardData.items) || [])];
    const hit = items.find((i) => i.kind === 'file' && /^image\//.test(i.type));
    if (!hit) return;
    const file = hit.getAsFile();
    if (file) { e.preventDefault(); attachFile(file); }
  });

  let dragDepth = 0;
  pane.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth += 1;
    pane.classList.add('drag-over');
    if (dropHint) dropHint.hidden = false;
  });
  pane.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  pane.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      pane.classList.remove('drag-over');
      if (dropHint) dropHint.hidden = true;
    }
  });
  pane.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    pane.classList.remove('drag-over');
    if (dropHint) dropHint.hidden = true;
    const file = [...e.dataTransfer.files].find((f) => /^image\//.test(f.type));
    if (file) attachFile(file);
    else toast('이미지 파일만 첨부할 수 있어요');
  });

  /* ── 알림 소리 ── */
  $('#sound-btn').addEventListener('click', () => {
    state.soundOn = !state.soundOn;
    try { localStorage.setItem(LS_SOUND, state.soundOn ? '1' : '0'); } catch { /* 무시 */ }
    renderSoundBtn();
    if (state.soundOn) playChime();
    toast(state.soundOn ? '알림 소리를 켰어요 🔔' : '알림 소리를 껐어요 🔕');
  });

  /* ── 라이트박스 ── */
  $('#lightbox-close').addEventListener('click', closeLightbox);
  $('#lightbox').addEventListener('click', (e) => {
    if (e.target.id === 'lightbox') closeLightbox();
  });

  /* ── 안 읽은 수 초기화 ── */
  $('#messages').addEventListener('scroll', () => {
    // 다른 탭에 있는 동안에는 스크롤 위치로 안 읽은 수를 지우지 않습니다.
    if (document.hidden || document.visibilityState !== 'visible') return;
    const feed = $('#messages');
    if (feed.scrollHeight - feed.scrollTop - feed.clientHeight < 60) clearUnread();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) clearUnread();
  });
  window.addEventListener('focus', clearUnread);

  /* ── 지도 위 멤버 아바타 → 그 방 열기 ── */
  $('#map-avatars').addEventListener('click', (e) => {
    const group = e.target.closest('.map-avatars-inner');
    if (!group) return;
    openRoom(group.dataset.room, { fromMap: true, focusInput: group.dataset.room === 'chat' });
  });

  $('#notice-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('#notice-input');
    const ok = await sendMessage(input.value, { pinned: true });
    if (ok) {
      input.value = '';
      toast('공지로 고정했어요');
    }
  });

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
      const nextStatus = STATUSES[nextIdx].id;
      if (nextStatus === (task.status || 'todo')) return;
      try {
        // v12: 진행 중으로 바뀐 시각·완료 시각을 함께 기록해 순위 계산에 씁니다.
        await state.store.update('tasks', id, { status: nextStatus, ...taskTimePatch(task, nextStatus) });
        await notifyTask('move', { ...task, status: nextStatus });
      } catch (err) { toast(errText(err)); }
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

  $('#status-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('#status-input');
    state.status = input.value.trim().slice(0, 60);
    try { localStorage.setItem(LS_STATUS, state.status); } catch { /* 무시 */ }
    pushPresence();
    renderLounge();
    renderPins();
    toast(state.status ? '상태를 남겼어요' : '상태를 지웠어요');
  });

  $('#me-btn').addEventListener('click', openMeDialog);
  $('#me-form').addEventListener('submit', (e) => {
    if (e.submitter && e.submitter.value === 'cancel') return;
    e.preventDefault();
    applyMeDialog();
    $('#me-dialog').close();
  });
  $('#me-dialog').addEventListener('close', () => { $('#codex-pairing-key').value = ''; });
  $('#codex-pairing-save').addEventListener('click', saveCodexPairing);
  $('#codex-pairing-remove').addEventListener('click', removeCodexPairing);
  $('#codex-pairing-key').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    saveCodexPairing();
  });

  $('#online-btn').addEventListener('click', () => openRoom('lounge', { fromMap: true }));
  $('#backup-btn').addEventListener('click', downloadBackup);

  /* ── 작업 시간 순위 (v12) ── */
  $('#rank-btn').addEventListener('click', openRank);
  $('#ceo-rank-open').addEventListener('click', openRank);
  $('#rank-close').addEventListener('click', closeRank);
  $('#rank-back').addEventListener('click', goHome);
  $('#rank-home').addEventListener('click', goHome);
  $('#rank-modal').addEventListener('click', (e) => {
    if (e.target.id === 'rank-modal') closeRank();
  });
  $('#rank-prev').addEventListener('click', () => {
    state.rank.month = shiftMonth(state.rank.month, -1);
    renderRank();
  });
  $('#rank-next').addEventListener('click', () => {
    const nextMonth = shiftMonth(state.rank.month, 1);
    if (nextMonth > monthKeyOf(now())) return;
    state.rank.month = nextMonth;
    renderRank();
  });
  $('#rank-metrics').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-metric]');
    if (!btn) return;
    state.rank.metric = btn.dataset.metric === 'active' ? 'active' : 'task';
    try { localStorage.setItem(LS_RANK_METRIC, state.rank.metric); } catch { /* 무시 */ }
    renderRank();
    renderCeoRankMini();
  });

  $('#sheet-close').addEventListener('click', () => closeSheet());
  /* v13: 어느 방에서든 한 번에 첫 화면(사무실 지도)으로 */
  $('#sheet-back').addEventListener('click', goHome);
  $('#sheet-home').addEventListener('click', goHome);
  $('#room-modal').addEventListener('click', (e) => {
    if (e.target.id === 'room-modal') closeSheet();
  });

  /* ── 대표실·탕비실 멤버 관리: 내보내기 / 복구 ── */
  $('#room-modal').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-action="kick"], button[data-action="restore"]');
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    const name = btn.dataset.name || '';
    if (btn.dataset.action === 'kick') {
      await kickMember({ name, badge: btn.dataset.badge || name });
    } else {
      await restoreMember({ name });
    }
  });
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const lb = $('#lightbox');
    if (lb && !lb.hidden) { closeLightbox(); return; }
    if (isRankOpen()) { closeRank(); return; }
    if (state.replyTo) { state.replyTo = null; renderReplyBar(); return; }
    closeSheet();
  });

  /* v13: 보이는 화면 크기가 바뀌어도(키보드·툴바·회전) 시트 헤더와 복귀 버튼이 화면 안에 남습니다. */
  syncViewport();
  window.addEventListener('resize', syncViewport);
  window.addEventListener('orientationchange', syncViewport);
  const vv = window.visualViewport;
  if (vv) {
    vv.addEventListener('resize', syncViewport);
    vv.addEventListener('scroll', syncViewport);
  }

  window.addEventListener('resize', syncTopOffset);
  if ('ResizeObserver' in window) {
    const bar = $('.topbar');
    if (bar) new ResizeObserver(syncTopOffset).observe(bar);
  }

  /* ── 내보내짐 화면: 다시 확인(새로고침) ── */
  const recheck = $('#kicked-recheck');
  if (recheck) recheck.addEventListener('click', () => location.reload());

  // 채팅창을 누르면 그 순간부터 '회의실'로 표시
  $('#chat-pane').addEventListener('pointerdown', () => {
    if (state.room !== 'chat') {
      state.room = 'chat';
      setPresenceRoom('chat');
      renderPins();
    }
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
  try { state.soundOn = localStorage.getItem(LS_SOUND) === '1'; } catch { /* 무시 */ }
  try {
    const savedMetric = localStorage.getItem(LS_RANK_METRIC);
    if (savedMetric === 'active' || savedMetric === 'task') state.rank.metric = savedMetric;
  } catch { /* 무시 */ }

  $('#lock-mode').textContent = isFirebaseConfigured(firebaseConfig) ? '실시간 동기화 모드' : '로컬 미리보기 모드';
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
