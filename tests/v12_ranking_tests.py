#!/usr/bin/env python3
"""
합동 비서실 v12 — 작업 시간 순위(⏱️) 테스트 (Playwright)

  python3 tests/v12_ranking_tests.py --target local     # 로컬 서버(127.0.0.1:8125)
  python3 tests/v12_ranking_tests.py --target live      # GitHub Pages 배포본

실제 Firebase 는 쓰지 않습니다(v11 테스트와 같은 방식):
  · firebase-config.js  → 가짜 설정
  · www.gstatic.com/firebasejs/** → localStorage 기반 '가짜 RTDB' 모듈로 대체
  · *firebaseio.com/** 요청은 abort
따라서 살아 있는 DB 에는 테스트 더미 데이터가 한 줄도 쓰이지 않습니다.

검사 항목
  1. 헤더 ⏱️ 순위 버튼 · 대표실 카드로 모달 열기
  2. 👑 1등 / 🐢 꼴등 카드 (0분 포함 · 강퇴 멤버 제외)
  3. 월간 막대 그래프 순위 · 시간 표기(0시간 0분 → 0분 규칙)
  4. 시간 기준 토글(할 일 진행 시간 ↔ 접속·활동 시간)
  5. 월 선택(< 2026년 12월 >) 과 지난달/이번 달 한계
  6. 할 일 상태 전환 시 startedAt/completedAt 기록
  7. 접속 시간·메시지 수 누적(workTime)
  8. 모바일 390px
  9. 콘솔 오류 0건
"""
import argparse
import functools
import http.server
import json
import os
import sys
import threading
import time
import traceback
import urllib.parse
import urllib.request
from datetime import datetime, timezone, timedelta

from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
LIVE = "https://tjdfyd6069-png.github.io/joint-assistant-office/"
PORT = 8125
KST = timezone(timedelta(hours=9))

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

MOCK_SDK_DB = r"""
const LS_KEY = '__mockRTDB';
const SUBS = new Set();
let BC = null;
try {
  if ('BroadcastChannel' in window) {
    BC = new BroadcastChannel('mockrtdb12');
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
function expandPatch(patch) {
  const out = {};
  for (const [k, v] of Object.entries(patch || {})) {
    const segs = String(k).split('/');
    let node = out;
    for (let i = 0; i < segs.length - 1; i += 1) {
      if (!node[segs[i]] || typeof node[segs[i]] !== 'object') node[segs[i]] = {};
      node = node[segs[i]];
    }
    node[segs[segs.length - 1]] = v;
  }
  return out;
}
function deepMerge(a, b) {
  const out = { ...(a || {}) };
  for (const [k, v] of Object.entries(b || {})) {
    out[k] = (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object')
      ? deepMerge(out[k], v) : v;
  }
  return out;
}
export function update(r, patch) {
  const cur = readPath(r.path);
  const base = (cur && typeof cur === 'object') ? cur : {};
  writePath(r.path, deepMerge(base, expandPatch(patch)));
  return Promise.resolve();
}
export function remove(r) { removePath(r.path); return Promise.resolve(); }
export function push(r) {
  const key = '-' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36).slice(-3);
  return { path: r.path + '/' + key, key };
}
export function onDisconnect(r) {
  return { remove() { return Promise.resolve(); }, set() { return Promise.resolve(); } };
}
"""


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
DIALOGS = []
DIALOG_MODE = {"accept": True}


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
    ctx.route("**/cdn.jsdelivr.net/**", lambda route: route.fulfill(
        status=200, content_type="text/css", body="/* font stub */"))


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


def now_ms():
    return int(time.time() * 1000)


def kst(y, mo, d, h=0, mi=0):
    return int(datetime(y, mo, d, h, mi, tzinfo=KST).timestamp() * 1000)


def fixture():
    """2026년 12월(이번 달) · 11월(지난달) 가짜 데이터

    할 일 기준(12월): 피클 9시간 · 제미나이 3시간 · 성룡 진행 중 2시간 · 부이/큐/오이 0분
    접속 기준(12월): 오이 5시간(메시지 12건) · 부이 30분(메시지 2건)
    """
    t = now_ms()
    dec1, dec2 = kst(2026, 12, 1), kst(2026, 12, 2)
    return {
        # ── 할 일 ──
        "rooms/joint-office/tasks/t1": {
            "title": "12월 보고서", "assignee": "피클", "by": "성룡", "status": "done",
            "ts": dec1 + 9 * 3600_000, "startedAt": dec1 + 9 * 3600_000,
            "completedAt": dec1 + 18 * 3600_000,
        },
        "rooms/joint-office/tasks/t2": {
            "title": "순위 기능 개발", "assignee": "성룡", "by": "성룡", "status": "doing",
            "ts": t - 2 * 3600_000, "startedAt": t - 2 * 3600_000,
        },
        "rooms/joint-office/tasks/t3": {
            "title": "예전에 끝낸 일", "assignee": "부이", "by": "성룡", "status": "done",
            "ts": dec1 + 10 * 3600_000,          # startedAt/completedAt 없음(구버전 데이터)
        },
        "rooms/joint-office/tasks/t4": {
            "title": "다음 주 준비", "assignee": "큐", "by": "성룡", "status": "todo",
            "ts": dec2,
        },
        "rooms/joint-office/tasks/t5": {
            "title": "자료 정리", "assignee": "제미나이", "by": "성룡", "status": "done",
            "ts": dec2 + 9 * 3600_000, "startedAt": dec2 + 9 * 3600_000,
            "completedAt": dec2 + 12 * 3600_000,
        },
        # ── workTime (12월) ──
        "rooms/joint-office/workTime/2026-12/오이": {
            "name": "오이", "badge": "오이", "updatedAt": t,
            "sessions": {"s-o": {"ms": 5 * 3600_000, "msgs": 12, "at": t}},
        },
        "rooms/joint-office/workTime/2026-12/부이": {
            "name": "부이", "badge": "부이", "updatedAt": t,
            "sessions": {"s-b": {"ms": 30 * 60_000, "msgs": 2, "at": t}},
        },
        # ── workTime (11월) — 12월 순위에는 나오면 안 됨 ──
        "rooms/joint-office/workTime/2026-11/오이": {
            "name": "오이", "badge": "오이", "updatedAt": t,
            "sessions": {"s-old": {"ms": 100 * 3600_000, "msgs": 40, "at": t}},
        },
    }


def seed(db=None, name="성룡", badge="성룡"):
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


def open_page(browser, base, viewport=(1280, 1000), init_script=None, console=None, timezone_id="Asia/Seoul"):
    ctx = browser.new_context(
        viewport={"width": viewport[0], "height": viewport[1]},
        timezone_id=timezone_id,
        locale="ko-KR",
    )
    install_routes(ctx)
    page = ctx.new_page()
    if init_script:
        page.add_init_script(init_script)
    watch(page, console if console is not None else RES.console)
    watch_dialogs(page)
    page.goto(base, wait_until="domcontentloaded")
    return ctx, page


def wait_app(page):
    page.wait_for_selector("#app:not([hidden])", timeout=12000)


def login(page):
    page.fill("#pin-input", "2026")
    page.fill("#name-input", "성룡")
    page.click('#badge-chips .chip[data-badge="성룡"]')
    page.click("#lock-form button[type=submit]")
    wait_app(page)


def send(page, text):
    page.fill("#chat-input", text)
    page.click("#chat-form .send")
    page.wait_for_timeout(350)


def open_room(page, room):
    page.click(f'#pins .pin[data-room="{room}"]')
    page.wait_for_timeout(250)


def db(page, path):
    return page.evaluate("(p) => { const s = JSON.parse(localStorage.getItem('__mockRTDB')||'{}');"
                         " const v = s[p]; return v === undefined ? null : v; }", path)


def db_keys(page, needle=""):
    keys = page.evaluate("() => Object.keys(JSON.parse(localStorage.getItem('__mockRTDB')||'{}'))")
    return [k for k in keys if needle in k]


def open_rank(page):
    page.click("#rank-btn")
    page.wait_for_selector("#rank-modal:not([hidden])", timeout=5000)
    page.wait_for_timeout(200)


def rank_rows(page):
    return page.evaluate("""() => [...document.querySelectorAll('#rank-list .rank-row')].map(r => ({
        name: r.dataset.name,
        ms: Number(r.dataset.ms),
        rank: Number(r.dataset.rank),
        time: r.querySelector('.rank-row-time')?.textContent || '',
        width: r.querySelector('.rank-bar i')?.style.width || '',
        medal: r.querySelector('.rank-medal')?.textContent || '',
    }))""")


def run(name, fn, *args):
    try:
        detail = fn(*args) or ""
        RES.ok(name, detail)
        return True
    except Exception as exc:  # noqa: BLE001
        RES.fail(name, f"{type(exc).__name__}: {exc}")
        traceback.print_exc(limit=2)
        return False


# ─────────────────────────── test cases ───────────────────────────

def t_open_and_cards(browser, base):
    """헤더 ⏱️ 순위 → 1등/꼴등 카드 + 막대 그래프"""
    ctx, page = open_page(browser, base, init_script=seed(fixture()))
    try:
        wait_app(page)
        page.wait_for_timeout(400)
        check(page.locator("#rank-btn").count() == 1, "상단 헤더에 ⏱️ 순위 버튼")
        open_rank(page)

        check("2026년 12월" in page.inner_text("#rank-month-label"), f"기본 달: {page.inner_text('#rank-month-label')}")

        hero = page.inner_text("#rank-hero")
        check("이번 달 1등" in hero, f"1등 카드 제목: {hero}")
        check("피클" in hero, f"1등 멤버: {hero}")
        check("9시간 0분" in hero, f"1등 시간: {hero}")
        check("완료 1건" in hero, f"완료 건수: {hero}")
        check(page.locator("#rank-hero .rank-face").count() == 1, "1등 아바타")

        zero = page.inner_text("#rank-zero")
        check("이번 달 꼴등" in zero, f"꼴등 카드 제목: {zero}")
        check("0분 포함" in zero, f"0분 포함 표기: {zero}")

        rows = rank_rows(page)
        names = [r["name"] for r in rows]
        check(len(rows) == 6, f"6명(피클·제미나이·성룡·부이·오이·큐): {names}")
        check(names[0] == "피클" and rows[0]["time"] == "9시간 0분", f"1위: {rows[0]}")
        check(names[1] == "제미나이" and rows[1]["time"] == "3시간 0분", f"2위: {rows[1]}")
        check(names[2] == "성룡" and rows[2]["time"].startswith("2시간"), f"3위(진행 중 실시간): {rows[2]}")
        check(7200_000 <= rows[2]["ms"] <= 7500_000, f"진행 중 2시간 근처: {rows[2]['ms']}")
        check(rows[0]["medal"] == "🥇" and rows[1]["medal"] == "🥈" and rows[2]["medal"] == "🥉", "메달 표시")
        check(rows[-1]["ms"] == 0 and rows[-1]["time"] == "0분", f"꼴등 0분: {rows[-1]}")
        check(rows[-1]["name"] in zero, f"꼴등 카드가 목록 마지막과 같음: {rows[-1]['name']} / {zero}")

        widths = [r["width"] for r in rows]
        check(widths[0] == "100%", f"1위 막대 100%: {widths[0]}")
        check(widths[-1] in ("0%", "", "3%"), f"0분 막대: {widths[-1]}")
        check("0시간" not in " ".join(r["time"] for r in rows), f"0시간 0분 대신 0분 표기: {[r['time'] for r in rows]}")
        full_titles = page.evaluate("() => [...document.querySelectorAll('#rank-list .rank-row-time')]"
                                    ".map(s => s.getAttribute('title'))")
        check("0시간 0분" in full_titles, f"0시간 0분 형식(툴팀)도 제공: {full_titles}")
        check("9시간 0분" in full_titles, f"시간 형식 툴팀: {full_titles}")
        return f"1등 피클 9시간 / 꼴등 {rows[-1]['name']} 0분 · {len(rows)}명"
    finally:
        ctx.close()


def t_legacy_and_kicked(browser, base):
    """구버전 할 일(시각 없음) 방어 + 강퇴 멤버 제외·복구"""
    ctx, page = open_page(browser, base, init_script=seed(fixture()))
    try:
        wait_app(page)
        page.wait_for_timeout(300)
        open_rank(page)
        rows = {r["name"]: r for r in rank_rows(page)}
        check("부이" in rows and rows["부이"]["ms"] == 0, f"startedAt 없는 완료 할 일은 0분: {rows.get('부이')}")
        check("큐" in rows and rows["큐"]["time"] == "0분", f"대기 할 일도 0분으로 표시: {rows.get('큐')}")
        check("제미나이" in rows, "강퇴 전에는 제미나이가 순위에 있음")
        page.click("#rank-close")

        open_room(page, "ceo")
        page.locator('#ceo-member-manage .member-row[data-name="제미나이"] button[data-action="kick"]').click()
        page.wait_for_timeout(500)
        page.click("#sheet-close")
        open_rank(page)
        rows = rank_rows(page)
        check("제미나이" not in [r["name"] for r in rows], f"강퇴 멤버는 순위에서 제외: {[r['name'] for r in rows]}")
        check(len(rows) == 5, f"5명으로 줄어듦: {len(rows)}")
        check("9시간 0분" in page.inner_text("#rank-list"), "나머지 순위는 그대로")
        page.click("#rank-close")

        open_room(page, "ceo")
        page.locator('#ceo-kicked-list .member-row[data-name="제미나이"] button[data-action="restore"]').click()
        page.wait_for_timeout(500)
        page.click("#sheet-close")
        open_rank(page)
        rows = rank_rows(page)
        check("제미나이" in [r["name"] for r in rows], f"복구하면 다시 순위에 나옴: {[r['name'] for r in rows]}")
        return "구버전 할 일 0분 처리 · 강퇴 제외/복구 OK"
    finally:
        ctx.close()


def t_metric_toggle(browser, base):
    """기준 토글: 할 일 진행 시간 ↔ 접속·활동 시간"""
    ctx, page = open_page(browser, base, init_script=seed(fixture()))
    try:
        wait_app(page)
        page.wait_for_timeout(300)
        open_rank(page)
        tabs = page.locator("#rank-metrics button")
        check(tabs.count() == 2, f"기준 토글 2개: {tabs.count()}")
        check("할 일 진행 시간" in tabs.nth(0).inner_text(), tabs.nth(0).inner_text())
        check(tabs.nth(0).get_attribute("aria-selected") == "true", "기본은 할 일 진행 시간")

        tabs.nth(1).click()
        page.wait_for_timeout(250)
        rows = rank_rows(page)
        check(rows[0]["name"] == "오이" and rows[0]["time"] == "5시간 0분", f"접속 기준 1위 오이 5시간: {rows[0]}")
        check(rows[1]["name"] == "부이" and rows[1]["time"] == "30분", f"접속 기준 2위 부이 30분: {rows[1]}")
        hero = page.inner_text("#rank-hero")
        check("오이" in hero and "5시간 0분" in hero, f"접속 기준 1등 카드: {hero}")
        check("메시지 12건" in hero, f"메시지 수 표시: {hero}")
        note = page.inner_text("#rank-note")
        check("1분마다" in note, f"기준 설명: {note}")
        saved = page.evaluate("() => localStorage.getItem('joffice.rank.metric')")
        check(saved == "active", f"기준 저장: {saved}")

        page.click("#rank-metrics button[data-metric='task']")
        page.wait_for_timeout(200)
        rows = rank_rows(page)
        check(rows[0]["name"] == "피클", f"다시 할 일 기준 1위 피클: {rows[0]}")
        return "기준 전환 · 저장 · 설명 문구 OK"
    finally:
        ctx.close()


def t_month_nav(browser, base):
    """< 2026년 12월 > 월 이동과 이번 달 한계"""
    ctx, page = open_page(browser, base, init_script=seed(fixture()))
    try:
        wait_app(page)
        page.wait_for_timeout(300)
        open_rank(page)
        check("2026년 12월" in page.inner_text("#rank-month-label"), page.inner_text("#rank-month-label"))
        check(page.locator("#rank-next").is_disabled(), "이번 달에서는 다음 달 버튼 비활성")

        page.click("#rank-prev")
        page.wait_for_timeout(250)
        check("2026년 11월" in page.inner_text("#rank-month-label"), page.inner_text("#rank-month-label"))
        check("11월 1일부터 11월 30일까지" in page.inner_text("#rank-hero"), page.inner_text("#rank-hero"))
        nov = rank_rows(page)
        check(len(nov) == 1 and nov[0]["name"] == "오이", f"11월 할 일은 없고 접속 기록만 있는 오이: {nov}")
        check(nov[0]["time"] == "0분", f"11월 할 일 기준 오이는 0분: {nov[0]}")
        check(page.locator("#rank-next").is_enabled(), "지난달에서는 다음 달 버튼 활성")

        page.click("#rank-metrics button[data-metric='active']")
        page.wait_for_timeout(200)
        rows = rank_rows(page)
        check(rows and rows[0]["name"] == "오이" and rows[0]["time"] == "100시간 0분", f"11월 접속 기록: {rows[:2]}")
        check("11월 일한 시간 순위" in page.inner_text("#rank-list-title"), page.inner_text("#rank-list-title"))

        page.click("#rank-next")
        page.wait_for_timeout(250)
        check("2026년 12월" in page.inner_text("#rank-month-label"), "다음 달로 복귀")
        rows = rank_rows(page)
        check(rows[0]["time"] == "5시간 0분", f"12월 접속 기록(11월 100시간 섞이지 않음): {rows[0]}")
        return "월 이동 · 이번 달 한계 · 월별 분리 OK"
    finally:
        ctx.close()


def t_ceo_card_and_escape(browser, base):
    """대표실 카드 미리보기 · 순위 열기 · ESC 닫기"""
    ctx, page = open_page(browser, base, init_script=seed(fixture()))
    try:
        wait_app(page)
        page.wait_for_timeout(400)
        open_room(page, "ceo")
        mini = page.inner_text("#ceo-rank-mini")
        check("피클" in mini and "9시간 0분" in mini, f"대표실 미리보기: {mini}")
        check(page.locator("#ceo-rank-mini .rank-mini-row").count() == 3, "상위 3명")
        check("2026년 12월" in page.inner_text("#ceo-rank-top"), page.inner_text("#ceo-rank-top"))

        page.click("#ceo-rank-open")
        page.wait_for_selector("#rank-modal:not([hidden])", timeout=4000)
        check("9시간 0분" in page.inner_text("#rank-hero"), "대표실에서 연 순위 모달")
        page.keyboard.press("Escape")
        page.wait_for_timeout(250)
        check(page.locator("#rank-modal").is_hidden(), "ESC 로 닫힘")
        check(page.locator("#room-modal").is_visible(), "대표실 시트는 그대로")
        page.click("#room-modal", position={"x": 5, "y": 5})
        page.wait_for_timeout(200)
        return "대표실 미리보기 · 모달 열기 · ESC OK"
    finally:
        ctx.close()


def t_task_timestamps(browser, base):
    """작업실 상태 전환 → startedAt/completedAt 기록"""
    ctx, page = open_page(browser, base, init_script=seed(fixture()))
    try:
        wait_app(page)
        open_room(page, "tasks")
        page.fill("#task-title", "순위 확인용 할 일")
        page.select_option("#task-assignee", "부이")
        page.click("#task-form button[type=submit]")
        page.wait_for_timeout(500)

        task_ids = [k for k in db_keys(page, "/tasks/") if k.count("/") == 3]
        new_ids = [k for k in task_ids if (db(page, k) or {}).get("title") == "순위 확인용 할 일"]
        check(len(new_ids) == 1, f"새 할 일 저장: {task_ids}")
        path = new_ids[0]
        stored = db(page, path)
        check(stored.get("status") == "todo", f"처음엔 대기: {stored}")

        card = page.locator(f'#col-todo .task[data-id="{path.rsplit("/", 1)[1]}"]')
        check(card.count() == 1, "대기 칼럼에 카드")
        card.locator('button[data-action="move"][data-dir="1"]').click()
        page.wait_for_timeout(600)
        stored = db(page, path)
        check(stored.get("status") == "doing", f"진행 중으로 이동: {stored}")
        started = stored.get("startedAt")
        check(isinstance(started, (int, float)) and started > 0, f"startedAt 기록: {stored}")

        doing_card = page.locator(f'#col-doing .task[data-id="{path.rsplit("/", 1)[1]}"]')
        page.wait_for_timeout(1100)
        doing_card.locator('button[data-action="move"][data-dir="1"]').click()
        page.wait_for_timeout(600)
        stored = db(page, path)
        check(stored.get("status") == "done", f"완료로 이동: {stored}")
        done_at = stored.get("completedAt")
        check(isinstance(done_at, (int, float)) and done_at > 0, f"completedAt 기록: {stored}")
        check(done_at >= started + 1000, f"완료 시각이 시작 이후: {started} → {done_at}")
        check(stored.get("startedAt") == started, "시작 시각은 유지")
        return f"startedAt={started % 100000} · completedAt={done_at % 100000} 기록 OK"
    finally:
        ctx.close()


def t_worktime_record(browser, base):
    """접속 시간·메시지 수가 workTime 에 쌓이고 순위에 반영"""
    ctx, page = open_page(browser, base, init_script=seed(fixture()))
    try:
        wait_app(page)
        page.wait_for_timeout(1300)
        send(page, "활동 시간 기록 확인")
        page.wait_for_timeout(400)

        keys = db_keys(page, "workTime/2026-12/성룡")
        check(len(keys) >= 1, f"workTime/2026-12/성룡 기록: {db_keys(page, 'workTime')}")
        member = db(page, "rooms/joint-office/workTime/2026-12/성룡")
        check(member and member.get("name") == "성룡", f"멤버 이름 저장: {member}")
        sessions = (member or {}).get("sessions") or {}
        check(len(sessions) == 1, f"세션 1개: {sessions}")
        sess = list(sessions.values())[0]
        check(sess.get("msgs") == 1, f"메시지 1건 기록: {sess}")
        check(sess.get("ms") >= 900, f"접속 시간 누적(1초 이상): {sess}")

        send(page, "두 번째 메시지")
        page.wait_for_timeout(400)
        sess = list((db(page, "rooms/joint-office/workTime/2026-12/성룡") or {}).get("sessions", {}).values())[0]
        check(sess.get("msgs") == 2, f"메시지 2건으로 증가: {sess}")

        open_rank(page)
        page.click("#rank-metrics button[data-metric='active']")
        page.wait_for_timeout(250)
        row = page.locator('#rank-list .rank-row[data-name="성룡"]')
        check(row.count() == 1, "성룡 행이 접속 기준 순위에 있음")
        check(row.get_attribute("data-ms") is not None and int(row.get_attribute("data-ms")) >= 1000,
              f"순위에 내 접속 시간 반영: {row.get_attribute('data-ms')}")
        chips = page.locator('#rank-list .rank-row[data-name="성룡"]').inner_text()
        check("성룡" in chips, chips)
        page.click("#rank-metrics button[data-metric='task']")
        page.click("#rank-close")
        return f"세션 ms={sess.get('ms')} · msgs={sess.get('msgs')} 기록 OK"
    finally:
        ctx.close()


def t_mobile(browser, base):
    """390px 모바일: 순위 카드·막대 그래프·토글이 넘치지 않아야"""
    ctx, page = open_page(browser, base, viewport=(390, 844), init_script=seed(fixture()))
    try:
        wait_app(page)
        page.wait_for_timeout(400)
        check(page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"),
              "가로 스크롤 없음(본 화면)")
        open_rank(page)
        check(page.locator("#rank-hero").is_visible(), "모바일 1등 카드")
        check(page.locator("#rank-zero").is_visible(), "모바일 꼴등 카드")
        check(page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"),
              "가로 스크롤 없음(순위)")
        rows = page.locator("#rank-list .rank-row")
        check(rows.count() == 6, f"모바일 행 수: {rows.count()}")
        box = page.locator("#rank-list .rank-row").first.bounding_box()
        check(box and box["width"] <= 391, f"행 폭: {box}")
        hero_box = page.locator("#rank-hero").bounding_box()
        check(hero_box and hero_box["width"] <= 391, f"카드 폭: {hero_box}")
        check(page.locator("#rank-metrics button").count() == 2, "모바일 토글 2개")
        page.click("#rank-metrics button[data-metric='active']")
        page.wait_for_timeout(200)
        check(page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"),
              "기준 전환 후에도 가로 스크롤 없음")
        return "390px 순위 화면 OK"
    finally:
        ctx.close()


def t_live_pin_entry(browser, base):
    """배포본 ?pin=2026 바로 입장 링크에서도 순위 버튼이 동작 (데이터는 가짜 DB)"""
    ctx, page = open_page(browser, base.rstrip("/") + "/?pin=2026", init_script=seed(fixture()))
    try:
        wait_app(page)
        page.wait_for_timeout(400)
        check(page.locator("#rank-btn").is_visible(), "?pin=2026 입장 후 ⏱️ 순위 버튼")
        open_rank(page)
        check("9시간 0분" in page.inner_text("#rank-hero"), "배포본 순위 카드")
        return "?pin=2026 배포본 순위 확인 OK"
    finally:
        ctx.close()


# ─────────────────────────── screenshots ───────────────────────────

def capture_shots(browser, base, suffix):
    section("스크린샷")
    shots = []
    try:
        ctx, page = open_page(browser, base, viewport=(1280, 1000), init_script=seed(fixture()))
        wait_app(page)
        page.wait_for_timeout(700)
        open_rank(page)
        page.wait_for_timeout(300)
        desktop = os.path.join(HERE, f"ranking-v12{'-' + suffix if suffix else ''}.png")
        page.locator("#rank-modal .rank-sheet").screenshot(path=desktop)
        shots.append(desktop)

        page.click("#rank-metrics button[data-metric='active']")
        page.wait_for_timeout(350)
        active = os.path.join(HERE, f"ranking-v12-active{'-' + suffix if suffix else ''}.png")
        page.locator("#rank-modal .rank-sheet").screenshot(path=active)
        shots.append(active)
        ctx.close()

        ctx, page = open_page(browser, base, viewport=(390, 844), init_script=seed(fixture()))
        wait_app(page)
        page.wait_for_timeout(600)
        open_rank(page)
        page.wait_for_timeout(300)
        mobile = os.path.join(HERE, f"ranking-v12-mobile{'-' + suffix if suffix else ''}.png")
        page.screenshot(path=mobile)
        shots.append(mobile)
        ctx.close()

        ctx, page = open_page(browser, base, viewport=(1280, 1000), init_script=seed(fixture()))
        wait_app(page)
        page.wait_for_timeout(500)
        open_room(page, "ceo")
        page.wait_for_timeout(300)
        ceo = os.path.join(HERE, f"ranking-v12-ceo{'-' + suffix if suffix else ''}.png")
        page.locator("#ceo-rank-card").scroll_into_view_if_needed()
        page.wait_for_timeout(250)
        page.locator("#ceo-rank-card").screenshot(path=ceo)
        shots.append(ceo)
        ctx.close()
        RES.ok("스크린샷 저장", ", ".join(os.path.basename(p) for p in shots))
    except Exception as exc:  # noqa: BLE001
        RES.fail("스크린샷", f"{type(exc).__name__}: {exc}")
    return shots


# ─────────────────────────── live assets ───────────────────────────

def live_assets():
    section("배포 파일 확인 (v13)")
    marks = {
        # 버전 쿼리(?v=13 …)는 파일 안에 그대로 들어 있는지 봅니다(부분 문자열 검사).
        "index.html": ["styles.css?v=13", "app.js?v=13", 'id="rank-btn"', 'id="rank-modal"',
                       'id="rank-hero"', 'id="rank-zero"', 'id="rank-list"', 'id="ceo-rank-mini"',
                       'id="sheet-back"', 'id="sheet-home"'],
        "app.js": ["rankRows", "taskStatsFor", "activeStatsFor", "taskTimePatch", "startWorkClock",
                   "workTime", "renderRankHero", "fmtDur", "RANK_METRICS"],
        "config.js": ["KNOWN_MEMBERS", "IMAGE_RULES"],
        "styles.css": ["rank-hero", "rank-zero", "rank-row", "rank-pill", "rank-metrics"],
    }
    for path in ["", "app.js?v=13", "styles.css?v=13", "config.js?v=13"]:
        name = "index.html" if not path else path.split("?")[0]
        url = urllib.parse.urljoin(LIVE, path) if path else LIVE
        try:
            req = urllib.request.Request(url, headers={"Cache-Control": "no-cache"})
            with urllib.request.urlopen(req, timeout=25) as r:
                status, body = r.status, r.read().decode("utf-8", "replace")
        except Exception as exc:  # noqa: BLE001
            RES.fail(f"HTTP {path or 'index'}", str(exc))
            continue
        missing = [m for m in marks.get(name, []) if m not in body]
        if missing:
            RES.fail(f"HTTP {status} {path or 'index'}", f"빠진 표식: {missing}")
        else:
            RES.ok(f"HTTP {status} {path or 'index'}", f"{len(body)} bytes · v12 표식 확인")


def run_suite(browser, base, shots=False):
    section("1. 헤더 버튼 · 1등/꼴등 카드 · 막대 그래프")
    run("순위 모달·카드", t_open_and_cards, browser, base)
    section("2. 구버전 할 일 방어 · 강퇴 제외/복구")
    run("구버전/강퇴 제외", t_legacy_and_kicked, browser, base)
    section("3. 기준 토글")
    run("기준 전환", t_metric_toggle, browser, base)
    section("4. 월 선택")
    run("월 이동", t_month_nav, browser, base)
    section("5. 대표실 카드 · ESC")
    run("대표실 카드·ESC", t_ceo_card_and_escape, browser, base)
    section("6. 할 일 상태 전환 시각")
    run("startedAt/completedAt", t_task_timestamps, browser, base)
    section("7. 접속 시간·메시지 누적")
    run("workTime 기록", t_worktime_record, browser, base)
    section("8. 모바일 390px")
    run("모바일 순위", t_mobile, browser, base)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--target", choices=["local", "live"], default="local")
    ap.add_argument("--no-shots", action="store_true", help="스크린샷 생략")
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
            if args.target == "live":
                section("9. 배포본 ?pin=2026 입장")
                run("?pin=2026 입장·순위", t_live_pin_entry, browser, LIVE)
            if not args.no_shots:
                capture_shots(browser, base, "" if args.target == "live" else "local")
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
