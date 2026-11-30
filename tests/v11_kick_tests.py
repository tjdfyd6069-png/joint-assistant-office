#!/usr/bin/env python3
"""
합동 비서실 v11 — 멤버 내보내기(강퇴) · 복구 테스트 (Playwright)

  python3 tests/v11_kick_tests.py --target local     # 로컬 서버(127.0.0.1:8124)
  python3 tests/v11_kick_tests.py --target live      # GitHub Pages 배포본

실제 Firebase 는 쓰지 않습니다:
  · firebase-config.js  → 설정된 것처럼 보이는 가짜 설정으로 바꿔 끼우고
  · www.gstatic.com/firebasejs/** → localStorage 기반 '가짜 RTDB' 모듈로 내려 줍니다.
    (여러 탭이 같은 저장소를 BroadcastChannel 로 공유하므로 presence·강퇴가 실제처럼 동작)
  · askGemini 함수 호출 → 가로채서 고정 답변 반환 (호출 횟수를 세어 '호출 없음'을 검증)
따라서 살아 있는 DB·Cloud Function 에는 아무것도 쓰지 않습니다.

※ 커밋 2bb5f48 에서 Gemini 연동을 비용 때문에 끈 상태입니다. 그래서 '제미나이 강퇴' 테스트는
  “강퇴 중에는 askGemini 요청이 0건이고 제미나이 답변이 생기지 않는다”를 확인하는 회귀 감시 역할을 합니다
  (나중에 Gemini 를 다시 켜면서 강퇴 확인을 빠뜨리면 이 테스트가 실패합니다).
"""
import argparse
import functools
import http.server
import json
import os
import sys
import threading
import traceback
import re
import urllib.parse
import urllib.request

from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
LIVE = "https://tjdfyd6069-png.github.io/joint-assistant-office/"
PORT = 8124

MOCK_FIREBASE_CONFIG = """
export const firebaseConfig = {
  apiKey: 'test-key', databaseURL: 'https://mock-rtdb.firebaseio.com', projectId: 'mock',
};
export function isFirebaseConfigured() { return true; }
export const FIREBASE_SDK_VERSION = '10.12.2';
"""

MOCK_SDK_APP = """
export function initializeApp(config) { return { options: config }; }
"""

# 가짜 Realtime Database — 경로→값을 localStorage 한 곳에 저장하고
# 같은 브라우저 컨텍스트의 다른 탭과 BroadcastChannel 로 동기화합니다.
MOCK_SDK_DB = r"""
const LS_KEY = '__mockRTDB';
const SUBS = new Set();
const DISCONNECT = new Map();
let BC = null;
try {
  if ('BroadcastChannel' in window) {
    BC = new BroadcastChannel('mockrtdb');
    BC.addEventListener('message', () => fire());
  }
} catch (e) { /* ignore */ }
window.addEventListener('storage', (e) => { if (e.key === LS_KEY) fire(); });

function load() {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}') || {}; } catch (e) { return {}; }
}
function clone(v) { return v === undefined ? null : JSON.parse(JSON.stringify(v)); }
function isPath(key, path) { return key === path || key.indexOf(path + '/') === 0; }
function save(store) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(store)); } catch (e) { /* ignore */ }
  if (BC) BC.postMessage('changed');
  fire();
}
export function readPath(path) {
  if (path === '.info/connected') return true;
  const store = load();
  if (Object.prototype.hasOwnProperty.call(store, path)) return clone(store[path]);
  const prefix = path + '/';
  let out = null;
  for (const key of Object.keys(store)) {
    if (key.indexOf(prefix) !== 0) continue;
    if (!out) out = {};
    const segs = key.slice(prefix.length).split('/');
    let node = out;
    for (let i = 0; i < segs.length - 1; i += 1) {
      if (!node[segs[i]] || typeof node[segs[i]] !== 'object') node[segs[i]] = {};
      node = node[segs[i]];
    }
    node[segs[segs.length - 1]] = clone(store[key]);
  }
  return out;
}
function writePath(path, value) {
  const store = load();
  for (const key of Object.keys(store)) if (isPath(key, path)) delete store[key];
  store[path] = clone(value);
  save(store);
}
function removePath(path) {
  const store = load();
  let touched = false;
  for (const key of Object.keys(store)) {
    if (isPath(key, path)) { delete store[key]; touched = true; }
  }
  if (touched) save(store); else fire();
}
function fire() {
  for (const sub of [...SUBS]) {
    try { sub.cb({ val: () => readPath(sub.ref.path), key: sub.ref.key }); }
    catch (e) { console.warn('[mock-rtdb] 구독 콜백 오류', e); }
  }
}
export function getDatabase() { return { mock: true }; }
export function ref(db, path) { const p = String(path); return { path: p, key: p.split('/').pop() }; }
export function child(r, path) { return ref(null, r.path + '/' + path); }
export function onValue(r, cb) {
  const entry = { ref: r, cb };
  SUBS.add(entry);
  cb({ val: () => readPath(r.path), key: r.key });
  return () => SUBS.delete(entry);
}
export function get(r) { return Promise.resolve({ val: () => readPath(r.path), key: r.key }); }
export function set(r, value) { writePath(r.path, value); return Promise.resolve(); }
export function update(r, patch) {
  const cur = readPath(r.path);
  const base = (cur && typeof cur === 'object') ? cur : {};
  writePath(r.path, { ...base, ...(patch || {}) });
  return Promise.resolve();
}
export function remove(r) { removePath(r.path); return Promise.resolve(); }
export function push(r) {
  const key = '-' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36).slice(-3);
  return { path: r.path + '/' + key, key };
}
export function onDisconnect(r) {
  // 실제 SDK 처럼 '끊길 때 할 일'만 등록하고 지금은 아무것도 지우지 않습니다.
  return {
    remove() { DISCONNECT.set(r.path, () => removePath(r.path)); return Promise.resolve(); },
    set(v) { DISCONNECT.set(r.path, () => writePath(r.path, v)); return Promise.resolve(); },
  };
}
export function runDisconnectHooks() {
  for (const fn of DISCONNECT.values()) { try { fn(); } catch (e) { /* ignore */ } }
  DISCONNECT.clear();
}
"""

BASE_TS = 1764550000000


# ─────────────────────────── helpers ───────────────────────────

class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


class Server:
    def __init__(self, root, port=PORT):
        handler = functools.partial(QuietHandler, directory=root)
        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)

    def start(self):
        self.thread.start()
        return self.httpd

    def stop(self):
        self.httpd.shutdown()


class Result:
    def __init__(self):
        self.rows = []
        self.console = []

    def ok(self, name, detail=""):
        self.rows.append((name, True, detail))
        print(f"  ✅ {name}" + (f" — {detail}" if detail else ""))

    def fail(self, name, detail):
        self.rows.append((name, False, detail))
        print(f"  ❌ {name} — {detail}")

    @property
    def failed(self):
        return [r for r in self.rows if not r[1]]


RES = Result()
DIALOGS = []          # confirm 창 문구 기록
GEMINI_CALLS = []     # askGemini 호출 body 기록


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)


def section(name):
    print(f"\n▶ {name}")


def install_routes(ctx):
    def sdk(route):
        url = route.request.url
        body = MOCK_SDK_APP if url.endswith("firebase-app.js") else MOCK_SDK_DB
        route.fulfill(status=200, content_type="application/javascript", body=body)

    ctx.route("**/firebase-config.js", lambda route: route.fulfill(
        status=200, content_type="application/javascript", body=MOCK_FIREBASE_CONFIG))
    ctx.route("**/www.gstatic.com/firebasejs/**", sdk)
    ctx.route("**/*firebaseio.com/**", lambda route: route.abort())
    ctx.route("**/askGemini", lambda route: _gemini_answer(route))
    ctx.route("**/cdn.jsdelivr.net/**", lambda route: route.fulfill(
        status=200, content_type="text/css", body="/* font stub */"))


def _gemini_answer(route):
    GEMINI_CALLS.append(route.request.post_data or "")
    route.fulfill(status=200, content_type="application/json",
                  body=json.dumps({"answer": "제미나이 답변입니다"}, ensure_ascii=False))


def watch(page, bucket):
    page.on("console", lambda m: bucket.append(f"{m.type}: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: bucket.append(f"pageerror: {e}"))


def watch_dialogs(page):
    def handler(dialog):
        DIALOGS.append(dialog.message)
        if DIALOG_MODE.get("accept", True):
            dialog.accept()
        else:
            dialog.dismiss()
    page.on("dialog", handler)


DIALOG_MODE = {"accept": True}


def seed(db=None, name="성룡", badge="성룡"):
    """초기 상태: 가짜 DB(선택) + 내 프로필 + 잠금 해제."""
    payload = json.dumps(db if db else {}, ensure_ascii=False)
    return """
(() => { try {
  const db = %s;
  const now = Date.now();
  for (const k of Object.keys(db)) {
    if (k.indexOf('/presence/') >= 0) {
      if (!db[k].updatedAt) db[k].updatedAt = now;
      if (!db[k].ts) db[k].ts = now;
    }
  }
  localStorage.setItem('__mockRTDB', JSON.stringify(db));
  localStorage.setItem('joffice.profile', JSON.stringify({ name: %s, badge: %s }));
  sessionStorage.setItem('joffice.unlocked.joint-office', JSON.stringify({ at: now }));
} catch (e) {} })();
""" % (payload, json.dumps(name, ensure_ascii=False), json.dumps(badge, ensure_ascii=False))


def profile_only(name="부이", badge="부이"):
    return """
(() => { try {
  localStorage.setItem('joffice.profile', JSON.stringify({ name: %s, badge: %s }));
  sessionStorage.setItem('joffice.unlocked.joint-office', JSON.stringify({ at: Date.now() }));
} catch (e) {} })();
""" % (json.dumps(name, ensure_ascii=False), json.dumps(badge, ensure_ascii=False))


def open_page(browser, base, viewport=(1280, 900), init_script=None, console=None):
    ctx = browser.new_context(viewport={"width": viewport[0], "height": viewport[1]})
    install_routes(ctx)
    page = ctx.new_page()
    if init_script:
        page.add_init_script(init_script)
    watch(page, console if console is not None else RES.console)
    watch_dialogs(page)
    page.goto(base, wait_until="domcontentloaded")
    return ctx, page


def wait_app(page):
    page.wait_for_selector("#app:not([hidden])", timeout=10000)


def login(page):
    page.fill("#pin-input", "2026")
    page.fill("#name-input", "성룡")
    page.click('#badge-chips .chip[data-badge="성룡"]')
    page.click("#lock-form button[type=submit]")
    wait_app(page)


def send(page, text):
    page.fill("#chat-input", text)
    page.click("#chat-form .send")
    page.wait_for_timeout(300)


def msg_texts(page):
    return page.locator("#messages .msg .msg-text").all_inner_texts()


def db(page, path):
    return page.evaluate("(p) => { const s = JSON.parse(localStorage.getItem('__mockRTDB')||'{}');"
                         " const v = s[p]; return v === undefined ? null : v; }", path)


def db_keys(page):
    return page.evaluate("() => Object.keys(JSON.parse(localStorage.getItem('__mockRTDB')||'{}'))")


def presence_of(page, names=None):
    """가짜 DB 에 남아 있는 presence 이름 목록"""
    keys = [k for k in db_keys(page) if "/presence/" in k]
    out = []
    for k in keys:
        row = db(page, k)
        if isinstance(row, dict) and row.get("name"):
            out.append(row.get("name"))
    return out


def open_room(page, room):
    page.click(f'#pins .pin[data-room="{room}"]')
    page.wait_for_timeout(220)


def chip_texts(page):
    return [t.strip() for t in page.locator("#mention-members .mention-chip").all_inner_texts()]


def run(name, fn, *args):
    try:
        detail = fn(*args) or ""
        RES.ok(name, detail)
        return True
    except Exception as exc:  # noqa: BLE001
        RES.fail(name, f"{type(exc).__name__}: {exc}")
        traceback.print_exc(limit=2)
        return False


def presences(*people):
    """가짜 DB 초기 presence 목록 만들기: (키, 이름, 배지)"""
    out = {}
    for i, (pid, name, badge) in enumerate(people):
        out[f"rooms/joint-office/presence/{pid}"] = {
            "name": name, "role": badge, "badge": badge, "room": "chat", "bubble": "테스트", "ts": 0,
        }
    return out


# ─────────────────────────── test cases ───────────────────────────

def t_kick_from_lounge(browser, base):
    """탕비실 접속자 목록에서 내보내기 → 시스템 공지 · presence 제거 · 칩 숨김 → 복구"""
    init = seed(db=presences(("p-bui", "부이", "부이"), ("p-oi", "오이", "오이")))
    ctx, page = open_page(browser, base, init_script=init)
    try:
        wait_app(page)
        page.wait_for_function("() => document.querySelectorAll('#lounge-people .person').length >= 3",
                               timeout=8000)
        open_room(page, "lounge")

        rows = page.locator("#lounge-people .person")
        names = [n.strip() for n in rows.locator(".p-name").all_inner_texts()]
        check(any("부이" in n for n in names), f"접속자 목록에 부이: {names}")
        me_row = page.locator('#lounge-people .person[data-name="성룡"]')
        check(me_row.locator('button[data-action="kick"]').count() == 0, "내 이름 옆에는 내보내기 없음")
        bui_row = page.locator('#lounge-people .person[data-name="부이"]')
        check(bui_row.locator('button[data-action="kick"]').count() == 1, "다른 멤버 옆에 내보내기 버튼")

        DIALOGS.clear()
        bui_row.locator('button[data-action="kick"]').click()
        page.wait_for_timeout(500)
        check(DIALOGS and "부이" in DIALOGS[0], f"내보내기 전 확인창: {DIALOGS}")

        kicked = db(page, "rooms/joint-office/kicked/부이")
        check(kicked is not None, "kicked/{safeKey} 에 기록")
        check(kicked.get("name") == "부이", f"name 저장: {kicked}")
        check(kicked.get("kickedBy") == "성룡", f"kickedBy 저장: {kicked}")
        check(isinstance(kicked.get("ts"), (int, float)) and kicked["ts"] > 0, f"ts 저장: {kicked}")

        check("부이" not in presence_of(page, ["부이"]), f"presence 에서 부이 제거: {presence_of(page, ['부이'])}")
        check("오이" in presence_of(page, ["오이"]), "다른 접속자는 그대로")

        hits = [t for t in msg_texts(page) if "내보냈습니다" in t]
        check(len(hits) == 1, f"시스템 공지 1건: {msg_texts(page)}")
        check(hits[0] == "🚫 [대표실] 성룡님이 부이님을 방에서 내보냈습니다.", f"공지 문구: {hits[0]}")
        sysnode = page.locator('#messages .msg[data-system-kind="kick"]')
        check(sysnode.count() == 1, "강퇴 공지는 시스템 메시지로 표시")
        check("대표실 알림" in sysnode.inner_text(), "시스템 메시지 머리글")

        check("@부이" not in chip_texts(page), f"멘션 칩에서 부이 숨김: {chip_texts(page)}")
        check("@제미나이" in chip_texts(page), "다른 멤버 칩은 유지")
        page.click("#sheet-close")
        check(page.locator('#lounge-people .person[data-name="부이"]').count() == 0,
              "탕비실 목록에서도 부이 숨김")

        open_room(page, "ceo")
        kicked_row = page.locator('#ceo-kicked-list .member-row[data-name="부이"]')
        check(kicked_row.count() == 1, "대표실 '내보낸 멤버' 에 부이")
        check("성룡" in kicked_row.inner_text(), "내보낸 사람 표시")
        check("1명" in page.inner_text("#ceo-kicked-count"), f"내보낸 인원: {page.inner_text('#ceo-kicked-count')}")

        kicked_row.locator('button[data-action="restore"]').click()
        page.wait_for_timeout(500)
        check(db(page, "rooms/joint-office/kicked/부이") is None, "복구 시 kicked 노드 삭제")
        allowed = [t for t in msg_texts(page) if "다시 허용했습니다" in t]
        check(len(allowed) == 1, f"복구 공지 1건: {msg_texts(page)}")
        check(allowed[0] == "✅ [대표실] 성룡님이 부이님의 입장을 다시 허용했습니다.", f"복구 문구: {allowed[0]}")
        check("@부이" in chip_texts(page), f"복구 후 멘션 칩 복귀: {chip_texts(page)}")
        check(page.locator('#ceo-kicked-list .member-row').count() == 0, "내보낸 멤버 목록 비움")
        return "탕비실 내보내기·공지·presence 제거·복구 OK"
    finally:
        ctx.close()


def t_kick_ai_member(browser, base):
    """대표실 멤버 관리에서 접속 중이 아닌 AI(제미나이)도 내보낼 수 있어야 한다"""
    ctx, page = open_page(browser, base, init_script=seed())
    try:
        wait_app(page)
        open_room(page, "ceo")
        rows = page.locator("#ceo-member-manage .member-row")
        labels = [t.strip() for t in rows.locator(".m-name").all_inner_texts()]
        for ai in ["제미나이", "피클", "부이", "큐", "GPT", "키링", "오이"]:
            check(ai in labels, f"멤버 관리 목록에 {ai}: {labels}")
        check("성룡" not in labels, "내 이름은 내보내기 목록에 없음")

        page.locator('#ceo-member-manage .member-row[data-name="제미나이"] button[data-action="kick"]').click()
        page.wait_for_timeout(450)
        kicked = db(page, "rooms/joint-office/kicked/제미나이")
        check(kicked and kicked["name"] == "제미나이", f"제미나이 강퇴 기록: {kicked}")
        check(page.locator('#ceo-member-manage .member-row[data-name="제미나이"]').count() == 0,
              "내보낸 뒤 후보 목록에서 제외")
        check(page.locator('#ceo-kicked-list .member-row[data-name="제미나이"]').count() == 1,
              "내보낸 멤버 목록에 추가")
        return "AI 멤버(제미나이) 접속 없이 내보내기 OK"
    finally:
        ctx.close()


def t_kick_cancel(browser, base):
    """확인창에서 취소하면 아무 일도 일어나지 않아야 한다"""
    ctx, page = open_page(browser, base, init_script=seed())
    try:
        wait_app(page)
        open_room(page, "ceo")
        before = len(msg_texts(page))
        DIALOGS.clear()
        DIALOG_MODE["accept"] = False
        try:
            page.locator('#ceo-member-manage .member-row[data-name="큐"] button[data-action="kick"]').click()
            page.wait_for_timeout(400)
        finally:
            DIALOG_MODE["accept"] = True
        check(dialogs_seen(), f"확인창이 떴어야 함: {DIALOGS}")
        check(db(page, "rooms/joint-office/kicked/큐") is None, "취소하면 kicked 기록 없음")
        check(len(msg_texts(page)) == before, "취소하면 공지도 없음")
        check(page.locator('#ceo-member-manage .member-row[data-name="큐"]').count() == 1, "목록 그대로")
        return "확인 취소 시 변화 없음 OK"
    finally:
        ctx.close()


def dialogs_seen():
    return len(DIALOGS) > 0


def t_safe_key_and_presence(browser, base):
    """Firebase 키에 못 쓰는 문자(. $ # [ ] /)는 _ 로 바꿔 저장해야 한다"""
    init = seed(db=presences(("p-weird", "테스트.멤버#1", "큐")))
    ctx, page = open_page(browser, base, init_script=init)
    try:
        wait_app(page)
        page.wait_for_function("() => document.querySelectorAll('#lounge-people .person').length >= 2",
                               timeout=8000)
        open_room(page, "lounge")
        row = page.locator('#lounge-people .person[data-name="테스트.멤버#1"]')
        check(row.count() == 1, f"이상한 이름 접속자 행: {presence_of(page, [])}")
        row.locator('button[data-action="kick"]').click()
        page.wait_for_timeout(450)

        key = "rooms/joint-office/kicked/테스트_멤버_1"
        stored = db(page, key)
        check(stored is not None, f"safeKey({key}) 로 저장: {[k for k in db_keys(page) if 'kicked' in k]}")
        check(stored["name"] == "테스트.멤버#1", f"원래 이름 보존: {stored}")
        for bad in [".", "$", "#", "[", "]", "/"]:
            check(bad not in key.split("kicked/")[1], f"키에 {bad} 없음: {key}")
        check("테스트.멤버#1" not in presence_of(page, []), "presence 에서 제거")
        return f"safeKey 저장({key}) · presence 제거 OK"
    finally:
        ctx.close()


def t_gemini_blocked(browser, base):
    """제미나이를 내보내는 동안 askGemini 요청이 나가지 않고 답변도 생기지 않아야 한다
    (현재 Gemini 연동은 커밋 2bb5f48 에서 꺼져 있어, 다시 켜질 때를 대비한 회귀 감시)"""
    GEMINI_CALLS.clear()
    ctx, page = open_page(browser, base, init_script=seed())
    try:
        wait_app(page)
        send(page, "첫 질문입니다")
        page.wait_for_timeout(700)
        check(len(GEMINI_CALLS) == 0, f"Gemini 연동은 꺼져 있음(요청 0건): {len(GEMINI_CALLS)}")
        check("제미나이 답변입니다" not in msg_texts(page), "제미나이 자동 답변 없음")

        open_room(page, "ceo")
        page.locator('#ceo-member-manage .member-row[data-name="제미나이"] button[data-action="kick"]').click()
        page.wait_for_timeout(400)
        page.click("#sheet-close")

        send(page, "제미나이 없는 두 번째 질문")
        page.wait_for_timeout(800)
        check(len(GEMINI_CALLS) == 0, f"강퇴 중 제미나이 호출 0건: {len(GEMINI_CALLS)}")
        check("제미나이 답변입니다" not in msg_texts(page), "강퇴 중 제미나이 답변 없음")
        check("제미나이 없는 두 번째 질문" in msg_texts(page), "내 메시지는 정상 전송")

        open_room(page, "ceo")
        page.locator('#ceo-kicked-list .member-row[data-name="제미나이"] button[data-action="restore"]').click()
        page.wait_for_timeout(400)
        page.click("#sheet-close")
        send(page, "복구 후 세 번째 질문")
        page.wait_for_timeout(800)
        check(len(GEMINI_CALLS) == 0, f"복구 후에도 Gemini 요청 없음(연동 꺼짐): {len(GEMINI_CALLS)}")
        check("복구 후 세 번째 질문" in msg_texts(page), "복구 후 메시지 전송 OK")
        return "강퇴 중 askGemini 0건·제미나이 답변 없음 (Gemini 연동 꺼짐) OK"
    finally:
        ctx.close()


def t_all_strip_and_chips(browser, base):
    """@all 응답 현황 칩에서도 내보낸 멤버가 빠져야 한다"""
    init = seed(db={
        "rooms/joint-office/messages/m1": {
            "name": "성룡", "badge": "성룡", "text": "@all 준비 상황 공유해 주세요", "ts": BASE_TS},
        "rooms/joint-office/messages/m2": {
            "name": "부이", "badge": "부이", "text": "확인했습니다", "ts": BASE_TS + 500},
    })
    ctx, page = open_page(browser, base, init_script=init)
    try:
        wait_app(page)
        strip = page.locator('#messages .msg[data-id="m1"] .resp-strip')
        check(strip.locator(".resp-chip").count() == 7, "처음에는 7명")
        page.wait_for_function("() => document.querySelectorAll('#messages .resp-chip').length === 7", timeout=5000)

        open_room(page, "ceo")
        for target in ["제미나이", "키링"]:
            page.locator(f'#ceo-member-manage .member-row[data-name="{target}"] button[data-action="kick"]').click()
            page.wait_for_timeout(400)
        page.click("#sheet-close")
        page.wait_for_timeout(300)

        chips = [t.replace("✅", "").replace("⏳", "").strip()
                 for t in strip.locator(".resp-chip").all_inner_texts()]
        check(len(chips) == 5, f"칩 5명으로 감소: {chips}")
        check("제미나이" not in chips and "키링" not in chips, f"내보낸 멤버 제외: {chips}")
        check("1/5" in strip.locator(".resp-title").inner_text(), f"요약도 5명 기준: {strip.locator('.resp-title').inner_text()}")
        check("@제미나이" not in chip_texts(page) and "@키링" not in chip_texts(page), "멘션 칩도 숨김")

        # 복구하면 다시 7명
        open_room(page, "ceo")
        for target in ["제미나이", "키링"]:
            page.locator(f'#ceo-kicked-list .member-row[data-name="{target}"] button[data-action="restore"]').click()
            page.wait_for_timeout(350)
        page.click("#sheet-close")
        page.wait_for_timeout(300)
        check(strip.locator(".resp-chip").count() == 7, "복구 후 7명 복귀")
        return "@all 응답 칩·멘션 칩 숨김/복귀 OK"
    finally:
        ctx.close()


def t_kicked_user_locked(browser, base):
    """내보내진 사용자는 잠금 화면을 보고, 복구되면 저절로 돌아온다"""
    init = seed(db=presences(("p-bui", "부이", "부이")))
    ctx, page = open_page(browser, base, init_script=init)          # 대표실: 성룡
    try:
        wait_app(page)
        # 부이 탭 (같은 컨텍스트 → 같은 가짜 DB)
        page2 = ctx.new_page()
        page2.add_init_script(profile_only("부이", "부이"))
        watch(page2, RES.console)
        watch_dialogs(page2)
        page2.goto(base, wait_until="domcontentloaded")
        wait_app(page2)

        page.wait_for_function(
            "() => [...document.querySelectorAll('#lounge-people .person')].length >= 2", timeout=8000) \
            if page.is_visible("#lounge-people") else None
        open_room(page, "lounge")
        page.wait_for_selector('#lounge-people .person[data-name="부이"]', timeout=8000)
        page.click("#sheet-close")

        # 성룡이 부이를 내보낸다
        open_room(page, "lounge")
        page.click('#lounge-people .person[data-name="부이"] button[data-action="kick"]')
        page.wait_for_timeout(700)

        page2.wait_for_selector("#kicked:not([hidden])", timeout=8000)
        check(page2.is_hidden("#app"), "내보내진 사용자는 본 화면 접근 차단")
        text = page2.inner_text("#kicked")
        check("방에서 내보내졌습니다. 대표실에서 복구할 수 있어요." in text, f"안내 문구: {text.strip()[:120]}")
        check("성룡" in page2.inner_text("#kicked-meta"), "누가 내보냈는지 표시")
        check(page2.locator("#chat-input").is_disabled(), "입력창 잠김")

        # 성룡이 복구 → 부이 화면 자동 복귀
        page.click("#sheet-close")
        open_room(page, "ceo")
        page.locator('#ceo-kicked-list .member-row[data-name="부이"] button[data-action="restore"]').click()
        page.wait_for_timeout(400)
        page.click("#sheet-close")

        page2.wait_for_selector("#kicked", state="hidden", timeout=8000)
        check(page2.is_visible("#app"), "복구되면 본 화면 복귀")
        check(not page2.locator("#chat-input").is_disabled(), "입력창 다시 열림")
        page2.fill("#chat-input", "복구되어 돌아왔습니다")
        page2.click("#chat-form .send")
        page2.wait_for_timeout(600)
        page.wait_for_timeout(500)
        check("복구되어 돌아왔습니다" in msg_texts(page), "복구된 사용자의 메시지가 대표실 탭에도 도착")
        return "강퇴 사용자 잠금 · 복구 자동 해제 OK"
    finally:
        ctx.close()


def t_kick_backup_intact(browser, base):
    """기존 화면(대표실 공지·전체 현황·작업실)이 그대로 동작해야 한다"""
    init = seed(db={
        "rooms/joint-office/messages/m1": {
            "name": "성룡", "badge": "성룡", "text": "기존 공지", "ts": BASE_TS, "pinned": True},
        "rooms/joint-office/tasks/t1": {
            "title": "기존 할 일", "assignee": "피클", "by": "성룡", "status": "todo", "ts": BASE_TS},
        "rooms/joint-office/links/l1": {
            "title": "회의록", "url": "https://example.com/doc", "tag": "회의록", "by": "피클", "ts": BASE_TS},
    })
    ctx, page = open_page(browser, base, init_script=init)
    try:
        wait_app(page)
        open_room(page, "ceo")
        check(page.locator("#ceo-notices .notice").count() == 1, "공지 그대로")
        check(page.locator("#ceo-stats .stat").count() == 4, "전체 현황 4칸")
        check(page.locator("#ceo-activity li").count() >= 1, "최근 활동")
        check(page.locator("#ceo-member-manage .member-row").count() >= 7, "멤버 관리 목록")
        check(page.locator("#ceo-kicked-list .empty").count() == 1, "내보낸 멤버 없음 안내")
        page.click("#sheet-close")
        open_room(page, "tasks")
        check(page.locator("#col-todo .task").count() == 1, "작업실 보드")
        page.click("#sheet-close")
        open_room(page, "links")
        check(page.locator(".link-card").count() == 1, "자료실 링크")
        return "기존 대표실·작업실·자료실 화면 유지 OK"
    finally:
        ctx.close()


def t_mobile_kick(browser, base):
    """390px 에서도 멤버 관리·내보내기 버튼이 넘치지 않아야 한다"""
    ctx, page = open_page(browser, base, viewport=(390, 844), init_script=seed())
    try:
        wait_app(page)
        page.wait_for_timeout(200)
        check(page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"),
              "가로 스크롤 없음")
        open_room(page, "ceo")
        page.wait_for_timeout(200)
        check(page.locator("#ceo-member-manage .member-row").count() >= 7, "모바일 멤버 관리 목록")
        box = page.locator('#ceo-member-manage .member-row[data-name="제미나이"]').bounding_box()
        check(box and box["width"] <= 391, f"행 폭: {box}")
        page.locator('#ceo-member-manage .member-row[data-name="제미나이"] button[data-action="kick"]').click()
        page.wait_for_timeout(400)
        check(page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"),
              "내보낸 뒤에도 가로 스크롤 없음")
        return "390px 멤버 관리 OK"
    finally:
        ctx.close()


# ─────────────────────────── runner ───────────────────────────

def run_suite(browser, base):
    section("1. 탕비실에서 내보내기 · 복구")
    run("탕비실 내보내기/복구", t_kick_from_lounge, browser, base)
    section("2. 대표실 멤버 관리")
    run("AI 멤버 내보내기", t_kick_ai_member, browser, base)
    section("3. 확인창 취소")
    run("확인 취소", t_kick_cancel, browser, base)
    section("4. 저장 키 정리")
    run("safeKey·presence 정리", t_safe_key_and_presence, browser, base)
    section("5. 제미나이 호출 없음")
    run("제미나이 강퇴 중 호출 없음", t_gemini_blocked, browser, base)
    section("6. @all 응답 칩 · 멘션 칩")
    run("@all/멘션 칩 숨김", t_all_strip_and_chips, browser, base)
    section("7. 강퇴 사용자 잠금 · 복구")
    run("강퇴 사용자 잠금/복구", t_kicked_user_locked, browser, base)
    section("8. 기존 화면 호환")
    run("기존 화면", t_kick_backup_intact, browser, base)
    section("9. 모바일 390px")
    run("모바일 멤버 관리", t_mobile_kick, browser, base)


def live_assets():
    """배포 파일 HTTP 200 + v11 표식 확인"""
    section("배포 파일 확인")
    marks = {
        # 버전 쿼리(?v=12 …)는 숫자만 바뀌므로 정규식으로 확인합니다.
        "index.html": [r"styles\.css\?v=\d+", r"app\.js\?v=\d+", 'id="kicked"', 'id="ceo-member-manage"', 'id="ceo-kicked-list"'],
        "app.js": ["kickMember", "restoreMember", "kicked", "kickKey", "KNOWN_MEMBERS", "renderKickedState"],
        "config.js": ["KNOWN_MEMBERS", "ALL_RESPONSE_MEMBERS", "IMAGE_RULES"],
        "styles.css": ["member-row", "kick-btn", "kicked"],
    }
    for path in ["", "app.js", "styles.css", "config.js"]:
        name = "index.html" if not path else path.split("?")[0]
        url = urllib.parse.urljoin(LIVE, path) if path else LIVE
        try:
            req = urllib.request.Request(url, headers={"Cache-Control": "no-cache"})
            with urllib.request.urlopen(req, timeout=25) as r:
                status, body = r.status, r.read().decode("utf-8", "replace")
        except Exception as exc:  # noqa: BLE001
            RES.fail(f"HTTP {path or 'index'}", str(exc))
            continue
        missing = [m for m in marks.get(name, []) if not re.search(m, body)]
        if missing:
            RES.fail(f"HTTP {status} {path or 'index'}", f"빠진 표식: {missing}")
        else:
            RES.ok(f"HTTP {status} {path or 'index'}", f"{len(body)} bytes · 표식 확인")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--target", choices=["local", "live"], default="local")
    args = ap.parse_args()

    srv = None
    if args.target == "local":
        srv = Server(ROOT)
        srv.start()
        base = f"http://127.0.0.1:{PORT}/"
    else:
        base = LIVE

    with sync_playwright() as p:
        browser = p.chromium.launch()
        try:
            if args.target == "live":
                live_assets()
            run_suite(browser, base)
            section("콘솔 오류")
            check(not RES.console, f"콘솔 오류: {RES.console[:5]}")
            RES.ok("콘솔 오류 없음", "0 errors")
        except AssertionError as exc:
            RES.fail("콘솔 오류 없음", str(exc))
        finally:
            browser.close()
            if srv:
                srv.stop()

    total = len(RES.rows)
    ok = total - len(RES.failed)
    print(f"\n결과: {ok}/{total} 통과")
    if RES.console:
        print(f"콘솔 오류 {len(RES.console)}건:")
        for line in RES.console[:10]:
            print("  -", line)
    for name, good, detail in RES.rows:
        if not good:
            print(f"❌ {name}: {detail}")
    sys.exit(0 if not RES.failed and not RES.console else 1)


if __name__ == "__main__":
    main()
