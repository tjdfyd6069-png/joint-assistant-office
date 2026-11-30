#!/usr/bin/env python3
"""
합동 비서실 v9 기능 테스트 (Playwright)

  python3 tests/v9_tests.py --target local     # 로컬 서버(127.0.0.1:8123)
  python3 tests/v9_tests.py --target live      # GitHub Pages 배포본

Firebase 는 전부 가로채서 '로컬 미리보기 모드'로 돌립니다.
(firebase-config.js 를 빈 설정으로 바꿔 주고, firebaseio/gstatic 요청은 차단 → 실제 방에 아무것도 쓰지 않음)
"""
import argparse
import functools
import http.server
import json
import os
import struct
import sys
import threading
import time
import traceback
import re
import urllib.parse
import urllib.request
import zlib

from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
LIVE = "https://tjdfyd6069-png.github.io/joint-assistant-office/"
PORT = 8123

MOCK_FIREBASE = """
export const firebaseConfig = { apiKey: '', databaseURL: '' };
export function isFirebaseConfigured() { return false; }
export const FIREBASE_SDK_VERSION = '10.12.2';
"""

BASE_TS = 1764550000000

# ─────────────────────────── helpers ───────────────────────────

def png_bytes(w, h, kind="grad"):
    """작은 PNG 생성기(외부 라이브러리 없이)."""
    rows = bytearray()
    for y in range(h):
        rows.append(0)
        for x in range(w):
            if kind == "noise":
                v = (x * 7919 + y * 104729 + (x * y) % 251) % 256
                rows += bytes([v, (v * 5 + 60) % 256, (v * 11 + 120) % 256])
            elif kind == "warm":
                t = (x / max(1, w - 1) * 0.7 + y / max(1, h - 1) * 0.3)
                rows += bytes([
                    int(250 - 80 * t),
                    int(226 - 70 * t),
                    int(186 - 96 * t),
                ])
            else:
                v = (x * 255) // max(1, w - 1)
                rows += bytes([v, (v * 3) % 256, (v * 7) % 256])

    def chunk(tag, data):
        return (struct.pack(">I", len(data)) + tag + data
                + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF))

    return (b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(bytes(rows), 6))
            + chunk(b"IEND", b""))


def write_png(path, w, h, kind="grad"):
    with open(path, "wb") as f:
        f.write(png_bytes(w, h, kind))
    return path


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


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)


def section(name):
    print(f"\n▶ {name}")


def install_routes(ctx):
    """Firebase 로 가는 모든 길을 막고, 폰트 CDN 만 조용히 대체."""
    ctx.route("**/firebase-config.js", lambda route: route.fulfill(
        status=200, content_type="application/javascript", body=MOCK_FIREBASE))
    ctx.route("**/*firebaseio.com/**", lambda route: route.abort())
    ctx.route("**/www.gstatic.com/firebasejs/**", lambda route: route.abort())
    ctx.route("**/cdn.jsdelivr.net/**", lambda route: route.fulfill(
        status=200, content_type="text/css", body="/* font stub */"))


def watch(page, bucket):
    page.on("console", lambda m: bucket.append(f"{m.type}: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: bucket.append(f"pageerror: {e}"))


def seed_script(messages=None, tasks=None, links=None, name="성룡", badge="성룡"):
    data = {
        "name": name,
        "badge": badge,
        "messages": messages,
        "tasks": tasks,
        "links": links,
    }
    return """
(() => { try {
  const seed = %s;
  localStorage.setItem("joffice.profile", JSON.stringify({ name: seed.name, badge: seed.badge }));
  sessionStorage.setItem("joffice.unlocked.joint-office", JSON.stringify({ at: Date.now() }));
  if (seed.messages) localStorage.setItem("joffice.joint-office.messages", JSON.stringify(seed.messages));
  if (seed.tasks) localStorage.setItem("joffice.joint-office.tasks", JSON.stringify(seed.tasks));
  if (seed.links) localStorage.setItem("joffice.joint-office.links", JSON.stringify(seed.links));
} catch (e) {} })();
""" % json.dumps(data, ensure_ascii=False)


def open_page(browser, base, viewport=(1280, 900), seed=None, console=None):
    ctx = browser.new_context(viewport={"width": viewport[0], "height": viewport[1]})
    install_routes(ctx)
    if seed:
        ctx.add_init_script(seed)
    page = ctx.new_page()
    watch(page, console if console is not None else RES.console)
    page.goto(base, wait_until="domcontentloaded")
    return ctx, page


def login(page):
    page.fill("#pin-input", "2026")
    page.fill("#name-input", "성룡")
    page.click('#badge-chips .chip[data-badge="성룡"]')
    page.click("#lock-form button[type=submit]")
    page.wait_for_selector("#app:not([hidden])", timeout=8000)


def wait_app(page):
    page.wait_for_selector("#app:not([hidden])", timeout=8000)


def send(page, text):
    page.fill("#chat-input", text)
    page.click("#chat-form .send")
    page.wait_for_timeout(180)


def msgs(page):
    return page.locator("#messages .msg")


def msg_texts(page):
    return page.locator("#messages .msg .msg-text").all_inner_texts()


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

def t_lock_and_basic(browser, base):
    console = []
    ctx, page = open_page(browser, base, console=console)
    try:
        check(page.is_visible("#lock"), "잠금 화면이 보여야 함")
        page.fill("#pin-input", "1111")
        page.fill("#name-input", "성룡")
        page.click("#lock-form button[type=submit]")
        page.wait_for_selector("#lock-error:not([hidden])", timeout=3000)
        check("PIN이 맞지 않아요" in page.inner_text("#lock-error"), "잘못된 PIN 안내가 보여야 함")
        check(page.is_visible("#lock"), "틀린 PIN 으로는 입장하지 않아야 함")

        page.fill("#pin-input", "2026")
        page.click('#badge-chips .chip[data-badge="성룡"]')
        page.click("#lock-form button[type=submit]")
        wait_app(page)
        check(page.title() == "🐙 합동 비서실", f"기본 제목 유지: {page.title()}")
        check(page.is_visible("#chat-pane"), "채팅 패널 상시 표시")
        check(page.is_visible("#map-stage"), "지도 표시")

        send(page, "첫 메모입니다")
        check(msgs(page).count() == 1, "메모 1건 렌더")
        check("첫 메모입니다" in msg_texts(page), "메모 본문 표시")
        check(page.locator("#messages .msg .badge").first.inner_text() == "성룡", "배지 표시")
        check(not console, f"콘솔 오류: {console}")
        return "PIN·입장·기본 채팅 OK"
    finally:
        ctx.close()


def t_all_response(browser, base):
    seed = seed_script(messages=[
        {"id": "m1", "name": "성룡", "badge": "성룡", "text": "@all 오늘 회의 준비 부탁해요", "ts": BASE_TS},
        {"id": "m2", "name": "부이", "badge": "부이", "text": "확인했습니다", "ts": BASE_TS + 500},
        {"id": "m3", "name": "피클", "badge": "피클", "text": "준비할게요", "ts": BASE_TS + 1500},
        {"id": "m4", "name": "성룡", "badge": "성룡", "text": "@전체 내일 7시에 봬요", "ts": BASE_TS + 3000},
    ])
    ctx, page = open_page(browser, base, seed=seed)
    try:
        wait_app(page)
        strip = page.locator('#messages .msg[data-id="m1"] .resp-strip')
        check(strip.count() == 1, "@all 메시지 아래 응답 스트립")
        chips = strip.locator(".resp-chip")
        check(chips.count() == 7, f"AI 멤버 7명 칩: {chips.count()}")
        labels = [c.inner_text().replace("✅", "").replace("⏳", "").strip() for c in chips.all()]
        check(labels == ["피클", "제미나이", "부이", "큐", "GPT", "키링", "오이"], f"칩 순서/이름: {labels}")
        ok = [c.inner_text().replace("✅", "").replace("⏳", "").strip()
              for c in strip.locator(".resp-chip.ok").all()]
        check(ok == ["피클", "부이"], f"응답 완료 멤버만 ✅: {ok}")
        check("2/7" in strip.locator(".resp-title").inner_text(), "응답 수 요약")
        check("⏳" in strip.locator(".resp-chip", has_text="제미나이").inner_text(),
              "응답 없는 멤버는 ⏳")
        check(page.locator('#messages .msg[data-id="m1"]').get_attribute("data-all") == "1",
              "@all 메시지 강조 속성")
        check(page.locator('#messages .msg[data-id="m4"] .resp-strip').count() == 1,
              "@전체 표기도 전체 호출로 인식")
        check("전체 호출" in page.locator('#messages .msg[data-id="m4"] .msg-all-pill').inner_text(),
              "@전체 배지 표시")
        return "7명 응답 칩·카운트 OK"
    finally:
        ctx.close()


def t_reply(browser, base):
    seed = seed_script(messages=[
        {"id": "r1", "name": "피클", "badge": "피클", "text": "블로그 초안 올려 두었습니다. 확인 부탁드려요.", "ts": BASE_TS},
        {"id": "r2", "name": "성룡", "badge": "성룡", "text": "네 확인할게요", "ts": BASE_TS + 800},
    ])
    ctx, page = open_page(browser, base, seed=seed)
    try:
        wait_app(page)
        page.hover('#messages .msg[data-id="r1"]')
        page.click('#messages .msg[data-id="r1"] button[data-action="reply"]')
        check(page.is_visible("#reply-bar"), "답장 미리보기 바 표시")
        check("피클" in page.inner_text("#reply-name"), "미리보기에 이름")
        check("블로그 초안" in page.inner_text("#reply-snippet"), "미리보기에 본문")

        send(page, "바로 볼게요")
        quote = page.locator("#messages .msg").last.locator(".quote-block")
        check(quote.count() == 1, "새 메모에 인용 블록")
        check("피클" in quote.inner_text() and "블로그 초안" in quote.inner_text(), "인용 내용 표시")
        check(not page.is_visible("#reply-bar"), "전송 후 답장 바 초기화")

        stored = page.evaluate("JSON.parse(localStorage.getItem('joffice.joint-office.messages')||'[]')")
        last = stored[-1]
        check(last.get("replyTo", {}).get("id") == "r1", "replyTo.id 저장")
        check(last["replyTo"].get("name") == "피클" and last["replyTo"].get("snippet"), "replyTo.name/snippet 저장")

        quote.click()
        page.wait_for_timeout(250)
        cls = page.locator('#messages .msg[data-id="r1"]').get_attribute("class")
        check("quote-flash" in (cls or ""), "원본 메모로 이동·강조")

        page.hover('#messages .msg[data-id="r2"]')
        page.click('#messages .msg[data-id="r2"] button[data-action="reply"]')
        check(page.is_visible("#reply-bar"), "두 번째 답장 표시")
        page.click("#reply-cancel")
        check(not page.is_visible("#reply-bar"), "답장 취소 ×")
        return "답장·인용·원본 이동 OK"
    finally:
        ctx.close()


def t_photo(browser, base):
    photo = write_png(os.path.join(HERE, "fixture-photo-1400.png"), 1400, 900, kind="noise")
    big = write_png(os.path.join(HERE, "fixture-photo-grad.png"), 1400, 900)
    ctx, page = open_page(browser, base)
    try:
        login(page)
        page.set_input_files("#file-input", photo)
        page.wait_for_selector("#attach-bar:not([hidden])", timeout=8000)
        src = page.get_attribute("#attach-thumb", "src")
        check(src.startswith("data:image/jpeg;base64,"), "압축 결과 JPEG Data URL")
        size_txt = page.inner_text("#attach-size")
        check("×" in size_txt and "KB" in size_txt, f"첨부 크기 안내: {size_txt}")
        dims = size_txt.split("·")[0].strip()
        w, h = [int(v) for v in dims.split("×")]
        check(max(w, h) <= 960, f"긴 변 960px 이하: {dims}")
        check(w == 960, f"1400px → 960px 축소: {dims}")

        send(page, "현장 사진")
        img = page.locator("#messages .msg .msg-img").first
        check(img.count() == 1, "말풍선 안 사진")
        imsrc = img.get_attribute("src")
        check(imsrc.startswith("data:image/jpeg;base64,"), "사진 src 검증 통과")
        stored = page.evaluate("JSON.parse(localStorage.getItem('joffice.joint-office.messages')||'[]')")
        check(stored[-1].get("imageData", "").startswith("data:image/jpeg;base64,"), "imageData 저장")
        check(len(stored[-1]["imageData"]) <= 400 * 1024, f"400KB 이하: {len(stored[-1]['imageData'])}자")
        check(not page.is_visible("#attach-bar"), "전송 후 첨부 바 초기화")

        img.click()
        page.wait_for_selector("#lightbox:not([hidden])", timeout=3000)
        check(page.get_attribute("#lightbox-img", "src").startswith("data:image/"), "라이트박스 사진")
        page.keyboard.press("Escape")
        page.wait_for_timeout(150)
        check(not page.is_visible("#lightbox"), "Esc 로 라이트박스 닫기")

        # 붙여넣기
        b64 = __import__("base64").b64encode(png_bytes(300, 200)).decode()
        page.evaluate("""(b64) => {
          const bin = atob(b64); const arr = new Uint8Array(bin.length);
          for (let i=0;i<bin.length;i++) arr[i]=bin.charCodeAt(i);
          const dt = new DataTransfer();
          dt.items.add(new File([arr], 'paste.png', {type:'image/png'}));
          document.getElementById('chat-pane').dispatchEvent(
            new ClipboardEvent('paste', {clipboardData: dt, bubbles: true, cancelable: true}));
        }""", b64)
        page.wait_for_selector("#attach-bar:not([hidden])", timeout=8000)
        page.click("#attach-cancel")
        check(not page.is_visible("#attach-bar"), "첨부 취소 ×")

        # 끌어다 놓기
        b64b = __import__("base64").b64encode(png_bytes(320, 240)).decode()
        page.evaluate("""(b64) => {
          const bin = atob(b64); const arr = new Uint8Array(bin.length);
          for (let i=0;i<bin.length;i++) arr[i]=bin.charCodeAt(i);
          const dt = new DataTransfer();
          dt.items.add(new File([arr], 'drop.png', {type:'image/png'}));
          const pane = document.getElementById('chat-pane');
          pane.dispatchEvent(new DragEvent('dragenter', {dataTransfer: dt, bubbles: true, cancelable: true}));
          pane.dispatchEvent(new DragEvent('drop', {dataTransfer: dt, bubbles: true, cancelable: true}));
        }""", b64b)
        page.wait_for_selector("#attach-bar:not([hidden])", timeout=8000)
        check(page.is_visible("#attach-bar"), "드래그 앤 드롭 첨부")

        # 사진만 보내기(글 없이)
        page.click("#chat-form .send")
        page.wait_for_timeout(200)
        check(page.locator("#messages .msg .msg-img").count() >= 2, "글 없이 사진만 전송")
        check(not page.is_visible("#attach-bar"), "전송 후 초기화")

        # 큰 그라데이션 사진도 400KB 이하로
        page.set_input_files("#file-input", big)
        page.wait_for_selector("#attach-bar:not([hidden])", timeout=8000)
        stored2 = page.evaluate("""() => {
          const el = document.getElementById('attach-thumb');
          return el.src.length;
        }""")
        check(stored2 <= 400 * 1024, f"큰 사진도 400KB 이하: {stored2}자")
        page.click("#attach-cancel")
        return f"압축·말풍선·라이트박스·붙여넣기·드롭 OK ({size_txt})"
    finally:
        ctx.close()


def t_tags(browser, base):
    seed = seed_script(messages=[
        {"id": "t1", "name": "피클", "badge": "피클", "text": "#블로그 상단 배너 이미지 교체했어요", "ts": BASE_TS},
        {"id": "t2", "name": "성룡", "badge": "성룡", "text": "#청년회 체육대회 준비", "ts": BASE_TS + 400},
        {"id": "t3", "name": "부이", "badge": "부이", "text": "태그 없는 메모", "ts": BASE_TS + 800},
    ])
    ctx, page = open_page(browser, base, seed=seed)
    try:
        wait_app(page)
        chips = page.locator("#chat-tags .tag-filter-chip")
        names = chips.all_inner_texts()
        check(names[0] == "전체", f"필터 첫 칩: {names}")
        check("#블로그" in names and "#청년회" in names, f"태그 칩: {names}")
        check(page.locator("#messages .tag-token").count() == 2, "본문 #태그 강조")

        page.click('#chat-tags .tag-filter-chip[data-tag="블로그"]')
        page.wait_for_timeout(150)
        check(msgs(page).count() == 1, f"#블로그 필터 결과 1건: {msgs(page).count()}")
        check("상단 배너" in msg_texts(page)[0], "필터된 내용")
        check("on" in (page.get_attribute('#chat-tags .tag-filter-chip[data-tag="블로그"]', "class") or ""),
              "선택 칩 활성")

        page.click('#chat-tags .tag-filter-chip[data-tag="청년회"]')
        page.wait_for_timeout(150)
        check(msgs(page).count() == 1 and "체육대회" in msg_texts(page)[0], "태그 전환")

        # 본문의 #태그 토큰 클릭 → 필터
        page.click('#chat-tags .tag-filter-chip[data-tag=""]')
        page.wait_for_timeout(150)
        page.click('#messages .msg[data-id="t1"] .tag-token')
        page.wait_for_timeout(150)
        check(msgs(page).count() == 1, "본문 #태그 클릭으로 필터")
        check(page.inner_text('#chat-tags .tag-filter-chip[data-tag="블로그"]').startswith("#블로그"),
              "칩 유지")

        # 새 메모에 #태그 입력 → 즉시 칩 추가
        page.click('#chat-tags .tag-filter-chip[data-tag=""]')
        send(page, "#여행 오키나와 후기 정리")
        page.wait_for_timeout(150)
        check("#여행" in page.locator("#chat-tags .tag-filter-chip").all_inner_texts(),
              "새 태그가 필터 바에 추가")

        # 다른 탭이 남긴 새 태그 메모도 필터에 반영
        page.evaluate("""() => {
          const msg = {id:'t9', name:'부이', badge:'부이', text:'#여행 사진 정리', ts: Date.now()};
          const arr = JSON.parse(localStorage.getItem('joffice.joint-office.messages')||'[]');
          arr.push(msg); localStorage.setItem('joffice.joint-office.messages', JSON.stringify(arr));
          window.dispatchEvent(new StorageEvent('storage', {key: 'joffice.joint-office.messages'}));
        }""")
        page.wait_for_timeout(300)
        page.click('#chat-tags .tag-filter-chip[data-tag="여행"]')
        page.wait_for_timeout(150)
        check(msgs(page).count() == 2, f"#여행 필터 2건: {msgs(page).count()}")
        check(all("여행" in t or "오키나와" in t for t in msg_texts(page)), "필터된 메모만 표시")
        return "태그 필터·본문 클릭·자동 추가 OK"
    finally:
        ctx.close()


def t_map_avatars(browser, base):
    ctx, page = open_page(browser, base)
    try:
        login(page)
        page.wait_for_timeout(200)
        groups = page.locator("#map-avatars .map-avatars-inner")
        check(groups.count() >= 1, "지도 위 아바타 그룹")
        rooms = page.locator("#map-avatars .map-avatars-inner").evaluate_all(
            "els => els.map(e => e.dataset.room)")
        check("chat" in rooms, f"채팅 중인 방(회의실)에 내 아바타: {rooms}")
        av = page.locator('#map-avatars .map-avatars-inner[data-room="chat"] .map-avatar').first
        check(av.inner_text().strip() == "성", f"아바타 이니셜: {av.inner_text()}")

        page.click('#pins .pin[data-room="tasks"]')
        page.wait_for_timeout(250)
        rooms2 = page.locator("#map-avatars .map-avatars-inner").evaluate_all(
            "els => els.map(e => e.dataset.room)")
        check("tasks" in rooms2 and "chat" not in rooms2, f"방 이동 시 아바타 이동: {rooms2}")
        page.click("#sheet-close")
        page.wait_for_timeout(150)
        return "지도 아바타 배지·방 이동 동기화 OK"
    finally:
        ctx.close()


def t_task_notify(browser, base):
    ctx, page = open_page(browser, base)
    try:
        login(page)
        before = msgs(page).count()
        page.click('#pins .pin[data-room="tasks"]')
        page.fill("#task-title", "회의록 정리")
        page.click("#task-form button[type=submit]")
        page.wait_for_timeout(300)
        texts = page.locator("#messages .msg.system .msg-text").all_inner_texts()
        check(len(texts) == 1, f"작업 추가 알림 1건: {texts}")
        check(texts[0] == '🗂 [작업실] 성룡: "회의록 정리" 추가', f"알림 문구: {texts[0]}")
        check(msgs(page).count() == before + 1, "메시지 1건 증가")
        task_id = page.evaluate("JSON.parse(localStorage.getItem('joffice.joint-office.tasks'))[0].id")

        page.click(f'#col-todo .task[data-id="{task_id}"] button[data-dir="1"]')
        page.wait_for_timeout(300)
        texts = page.locator("#messages .msg.system .msg-text").all_inner_texts()
        check(len(texts) == 2 and "→ 진행 중" in texts[-1], f"상태 이동 알림: {texts[-1]}")

        page.click(f'#col-doing .task[data-id="{task_id}"] button[data-dir="1"]')
        page.wait_for_timeout(300)
        texts = page.locator("#messages .msg.system .msg-text").all_inner_texts()
        check(len(texts) == 3 and "→ 완료" in texts[-1], f"완료 알림: {texts[-1]}")

        # 되풀이 알림 없음(잠시 기다려도 그대로)
        page.wait_for_timeout(900)
        check(page.locator("#messages .msg.system").count() == 3, "중복/반복 알림 없음")
        check(page.locator('#messages .msg[data-system="1"] .msg-avatar, #messages .msg[data-system="1"]').count() >= 1,
              "시스템 메시지 표시")
        return "추가·이동 알림, 중복 없음 OK"
    finally:
        ctx.close()


def t_unread_and_sound(browser, base):
    seed = seed_script(messages=[
        {"id": f"u{i}", "name": "피클", "badge": "피클", "text": f"지난 메모 {i}", "ts": BASE_TS + i}
        for i in range(1, 26)
    ])
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    install_routes(ctx)
    ctx.add_init_script(seed)
    page = ctx.new_page()
    watch(page, RES.console)
    page.goto(base, wait_until="domcontentloaded")
    try:
        wait_app(page)
        page.wait_for_timeout(300)
        check(page.title() == "🐙 합동 비서실", f"초기 제목: {page.title()}")

        other = ctx.new_page()
        watch(other, RES.console)
        other.goto(base, wait_until="domcontentloaded")

        # (1) 탭이 가려졌을 때 (headless 에서는 탭 전환이 hidden 을 만들지 않아 직접 흉내냄)
        page.evaluate("""() => {
          Object.defineProperty(document, 'hidden', {configurable: true, get: () => true});
          Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => 'hidden'});
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
        check(page.evaluate("document.hidden") is True, "백그라운드 탭 상태")
        other.evaluate("""() => {
          const arr = JSON.parse(localStorage.getItem('joffice.joint-office.messages')||'[]');
          arr.push({id:'un1', name:'피클', badge:'피클', text:'새 소식입니다', ts: Date.now()});
          localStorage.setItem('joffice.joint-office.messages', JSON.stringify(arr));
        }""")
        page.wait_for_function("() => document.title.startsWith('(1)')", timeout=5000)
        check(page.title() == "(1) 🐙 합동 비서실", f"안 읽은 수 제목: {page.title()}")

        other.evaluate("""() => {
          const arr = JSON.parse(localStorage.getItem('joffice.joint-office.messages')||'[]');
          arr.push({id:'un2', name:'부이', badge:'부이', text:'두 번째', ts: Date.now()+5});
          localStorage.setItem('joffice.joint-office.messages', JSON.stringify(arr));
        }""")
        page.wait_for_function("() => document.title.startsWith('(2)')", timeout=5000)
        check(page.title() == "(2) 🐙 합동 비서실", "누적 카운트")

        page.evaluate("""() => {
          Object.defineProperty(document, 'hidden', {configurable: true, get: () => false});
          Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => 'visible'});
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
        page.wait_for_timeout(250)
        check(page.title() == "🐙 합동 비서실", f"복귀 시 초기화: {page.title()}")

        # (2) 스크롤을 올려 둔 채 새 메모
        page.evaluate("document.getElementById('messages').scrollTop = 0")
        page.wait_for_timeout(200)
        other.evaluate("""() => {
          const arr = JSON.parse(localStorage.getItem('joffice.joint-office.messages')||'[]');
          arr.push({id:'un3', name:'피클', badge:'피클', text:'위로 올려 둔 상태', ts: Date.now()+10});
          localStorage.setItem('joffice.joint-office.messages', JSON.stringify(arr));
        }""")
        page.wait_for_function("() => document.title.startsWith('(1)')", timeout=5000)
        check(page.title() == "(1) 🐙 합동 비서실", "스크롤 위 상태에서 안 읽은 수")

        # 내가 보내는 메모는 안 읽은 수에 포함되지 않음
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        page.wait_for_timeout(200)
        send(page, "내가 쓴 메모")
        page.wait_for_timeout(200)
        check(page.title() == "🐙 합동 비서실", "내 메모는 카운트 제외")

        # 소리 토글
        btn = page.locator("#sound-btn")
        check(btn.inner_text().strip() == "🔕", "기본은 소리 꺼짐")
        btn.click()
        page.wait_for_timeout(150)
        check(btn.inner_text().strip() == "🔔", "켜면 🔔")
        check(btn.get_attribute("aria-pressed") == "true", "aria-pressed")
        check(page.evaluate("localStorage.getItem('joffice.sound')") == "1", "설정 저장")
        btn.click()
        check(page.evaluate("localStorage.getItem('joffice.sound')") == "0", "끄면 저장")
        return "제목 카운트·복귀 초기화·소리 토글 OK"
    finally:
        ctx.close()


def t_backwards(browser, base):
    seed = seed_script(
        messages=[
            {"id": "b1", "name": "피클", "badge": "피클", "text": "기존 메모 https://example.com 링크", "ts": BASE_TS},
            {"id": "b2", "name": "성룡", "badge": "성룡", "text": "고정할 메모", "ts": BASE_TS + 100, "pinned": True},
        ],
        tasks=[{"id": "k1", "title": "기존 할 일", "assignee": "피클", "by": "성룡", "status": "doing", "ts": BASE_TS}],
        links=[{"id": "l1", "title": "회의록", "url": "https://example.com/doc", "tag": "회의록", "by": "피클", "ts": BASE_TS}],
    )
    ctx, page = open_page(browser, base, seed=seed)
    try:
        wait_app(page)
        check(msgs(page).count() == 2, "기존 메시지 렌더")
        check(page.locator('#messages .msg-text a').count() == 1, "링크 자동 인식")
        check(page.is_visible("#pinned-wrap"), "고정 메모 영역")
        check(page.locator("#pinned-list .pin-item").count() == 1, "고정 메모 1건")

        page.click('#pins .pin[data-room="links"]')
        page.wait_for_timeout(200)
        check(page.locator(".link-card").count() == 1, "자료 링크 렌더")
        check(page.locator("#tag-filter .chip").count() == 2, "자료 태그 필터")
        page.click("#sheet-close")

        page.click('#pins .pin[data-room="tasks"]')
        page.wait_for_timeout(200)
        check(page.locator("#col-doing .task").count() == 1, "기존 할 일 보드")

        # 고정/해제 동작
        page.click("#sheet-close")
        page.hover('#messages .msg[data-id="b1"]')
        page.click('#messages .msg[data-id="b1"] button[data-action="pin"]')
        page.wait_for_timeout(200)
        check(page.locator("#pinned-list .pin-item").count() == 2, "고정 추가")
        page.click('#pinned-list .pin-item button[data-action="pin"]')
        page.wait_for_timeout(200)
        check(page.locator("#pinned-list .pin-item").count() == 1, "고정 해제")

        # 공지 폼
        page.click('#pins .pin[data-room="ceo"]')
        page.wait_for_timeout(200)
        page.fill("#notice-input", "새 공지입니다")
        page.click("#notice-form button[type=submit]")
        page.wait_for_timeout(250)
        check("새 공지입니다" in page.inner_text("#ceo-notices"), "공지 등록")
        page.click("#sheet-close")
        check(page.locator("#banner").count() == 1, "배너 영역 존재")
        return "기존 메시지·링크·할 일·고정·공지 호환 OK"
    finally:
        ctx.close()


def t_mobile(browser, base):
    seed = seed_script(messages=[
        {"id": "p1", "name": "피클", "badge": "피클", "text": "@all 모바일 확인 #블로그", "ts": BASE_TS},
        {"id": "p2", "name": "부이", "badge": "부이", "text": "확인했습니다", "ts": BASE_TS + 500},
    ])
    ctx, page = open_page(browser, base, viewport=(390, 844), seed=seed)
    try:
        wait_app(page)
        page.wait_for_timeout(300)
        width_ok = page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
        check(width_ok, "가로 스크롤 없음")
        check(page.is_visible("#chat-pane"), "채팅 패널 표시")
        check(page.is_visible("#chat-form"), "입력창 표시")
        check(page.is_visible("#attach-btn"), "📷 버튼 표시")
        box = page.locator("#chat-pane").bounding_box()
        check(box and box["x"] >= 0 and box["x"] + box["width"] <= 391, f"채팅 패널 폭: {box}")
        comp = page.locator("#chat-form").bounding_box()
        check(comp and comp["width"] > 300, f"입력창 폭: {comp}")
        page.screenshot(path=os.path.join(HERE, "mobile-v9.png"), full_page=True)
        # 모바일에서 전송/첨부 동작
        page.set_input_files("#file-input", os.path.join(HERE, "fixture-photo-1400.png"))
        page.wait_for_selector("#attach-bar:not([hidden])", timeout=8000)
        send(page, "모바일 사진")
        check(page.locator("#messages .msg .msg-img").count() >= 1, "모바일 사진 전송")
        return "390px 레이아웃·첨부 OK"
    finally:
        ctx.close()


def t_desktop_shot(browser, base):
    photo = write_png(os.path.join(HERE, "fixture-photo-grad.png"), 1200, 800, kind="warm")
    import base64
    with open(photo, "rb") as f:
        data_url = "data:image/png;base64," + base64.b64encode(f.read()).decode()
    tb = int(time.time() * 1000) - 3_600_000
    seed = seed_script(
        messages=[
            {"id": "d1", "name": "성룡", "badge": "성룡", "text": "@all 이번 주 청년회 준비 상황 공유 부탁해요 #청년회", "ts": tb},
            {"id": "d2", "name": "피클", "badge": "피클", "text": "노션 정리 끝났습니다. 회의록 링크 올려 둘게요 #청년회", "ts": tb + 60000},
            {"id": "d3", "name": "부이", "badge": "부이", "text": "블로그 초안 확인했습니다 #블로그", "ts": tb + 120000,
             "replyTo": {"id": "d2", "name": "피클", "snippet": "노션 정리 끝났습니다. 회의록 링크…"}},
            {"id": "d4", "name": "성룡", "badge": "성룡", "text": "현장 사진입니다", "ts": tb + 180000, "imageData": data_url},
            {"id": "d5", "name": "성룡", "badge": "성룡", "text": "회의록 정리", "ts": tb + 240000, "system": "task"},
        ],
        tasks=[
            {"id": "tk1", "title": "12월 첫 모임 공지", "assignee": "피클", "by": "성룡", "status": "todo", "ts": tb},
            {"id": "tk2", "title": "블로그 후기 원고", "assignee": "부이", "by": "성룡", "status": "doing", "ts": tb},
            {"id": "tk3", "title": "회의록 정리", "assignee": "성룡", "by": "성룡", "status": "done", "ts": tb},
        ],
        links=[{"id": "lk1", "title": "청년회 노션", "url": "https://notion.so", "tag": "회의록", "by": "피클", "ts": tb}],
    )
    ctx, page = open_page(browser, base, viewport=(1440, 960), seed=seed)
    try:
        wait_app(page)
        page.fill("#chat-input", "이번 주도 잘 부탁합니다 #청년회")
        page.wait_for_timeout(300)
        page.evaluate("window.scrollTo(0, 0); document.getElementById('messages').scrollTop = 0")
        page.wait_for_timeout(200)
        page.wait_for_timeout(200)
        out = os.path.join(HERE, "desktop-v9.png")
        page.screenshot(path=out, full_page=False)
        check(os.path.getsize(out) > 20000, "데스크톱 스크린샷 저장")
        check(page.locator("#messages .msg").count() == 5, "데모 메시지 5건")
        return out
    finally:
        ctx.close()


# ─────────────────────────── runner ───────────────────────────

def run_local(browser):
    global base
    srv = Server(ROOT)
    srv.start()
    base = f"http://127.0.0.1:{PORT}/"
    try:
        section("1. 잠금 · 기본 채팅")
        run("잠금/PIN/기본 채팅", t_lock_and_basic, browser, base)
        section("2. @all 응답 현황 칩")
        run("@all 응답 칩", t_all_response, browser, base)
        section("3. 답장/인용")
        run("답장·인용", t_reply, browser, base)
        section("4. 사진 첨부")
        run("사진 압축·전송·라이트박스", t_photo, browser, base)
        section("5. 주제 태그")
        run("태그 필터", t_tags, browser, base)
        section("6. 지도 아바타")
        run("지도 아바타", t_map_avatars, browser, base)
        section("7. 작업실 → 회의실 알림")
        run("작업실 알림", t_task_notify, browser, base)
        section("8. 안 읽은 수 · 알림음")
        run("안 읽은 수/소리", t_unread_and_sound, browser, base)
        section("9. 기존 기능 호환")
        run("기존 기능", t_backwards, browser, base)
        section("10. 모바일 390px")
        run("모바일 레이아웃", t_mobile, browser, base)
        section("11. 데스크톱 스크린샷")
        run("데스크톱 스크린샷", t_desktop_shot, browser, base)
    finally:
        srv.stop()


def run_live(browser):
    global base
    base = LIVE
    # 배포 파일 HTTP 200 + 새 코드 포함 확인
    section("배포 파일 확인")
    marks_by_path = {
        # 버전 쿼리(?v=12 …)는 숫자만 바뀌므로 정규식으로 확인합니다.
        "index.html": [r"styles\.css\?v=\d+", r"app\.js\?v=\d+", 'id="lightbox"', 'id="chat-tags"', 'id="map-avatars"', 'id="kicked"'],
        "app.js": ["ALL_RESPONSE_MEMBERS", "resp-strip", "imageData", "replyTo", "renderMapAvatars", "notifyTask", "clearUnread", "kickMember"],
        "config.js": ["ALL_RESPONSE_MEMBERS", "QUICK_TAGS", "IMAGE_RULES", "KNOWN_MEMBERS"],
        "styles.css": ["resp-strip", "map-avatar", "chat-tags", "lightbox", "member-row"],
    }
    for path in ["", "app.js", "styles.css", "config.js"]:
        name = "index.html" if not path else path.split("?")[0]
        url = urllib.parse.urljoin(LIVE, path) if path else LIVE
        try:
            req = urllib.request.Request(url, headers={"Cache-Control": "no-cache"})
            with urllib.request.urlopen(req, timeout=20) as r:
                status, body = r.status, r.read().decode("utf-8", "replace")
        except Exception as exc:  # noqa: BLE001
            RES.fail(f"HTTP {path}", str(exc))
            continue
        missing = [m for m in marks_by_path.get(name, []) if not re.search(m, body)]
        if missing:
            RES.fail(f"HTTP {status} {path or 'index'}", f"빠진 표식: {missing}")
        else:
            RES.ok(f"HTTP {status} {path or 'index'}", f"{len(body)} bytes · 표식 확인")

    section("배포본: 잠금 · 기본 채팅")
    run("잠금/PIN/기본 채팅", t_lock_and_basic, browser, LIVE)
    section("배포본: @all 응답 칩")
    run("@all 응답 칩", t_all_response, browser, LIVE)
    section("배포본: 답장")
    run("답장·인용", t_reply, browser, LIVE)
    section("배포본: 사진")
    run("사진 압축·전송", t_photo, browser, LIVE)
    section("배포본: 태그")
    run("태그 필터", t_tags, browser, LIVE)
    section("배포본: 지도 아바타")
    run("지도 아바타", t_map_avatars, browser, LIVE)
    section("배포본: 작업실 알림")
    run("작업실 알림", t_task_notify, browser, LIVE)
    section("배포본: 안 읽은 수")
    run("안 읽은 수/소리", t_unread_and_sound, browser, LIVE)
    section("배포본: 기존 기능")
    run("기존 기능", t_backwards, browser, LIVE)
    section("배포본: 모바일")
    run("모바일 레이아웃", t_mobile, browser, LIVE)
    section("배포본: 서비스워커/콘솔")
    run("콘솔 오류 없음", lambda b, u: _no_console(), browser, LIVE)


def _no_console():
    check(not RES.console, f"콘솔 오류: {RES.console[:5]}")
    return "0 console errors"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--target", choices=["local", "live"], default="local")
    args = ap.parse_args()
    with sync_playwright() as p:
        browser = p.chromium.launch()
        try:
            if args.target == "local":
                run_local(browser)
            else:
                run_live(browser)
        finally:
            browser.close()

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
