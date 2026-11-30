#!/usr/bin/env python3
"""
합동 비서실 v13 — 방 시트에서 '첫 화면으로 돌아가기' 테스트 (Playwright)

  python3 tests/v13_home_back_tests.py --target local     # 로컬 서버(127.0.0.1:8125)
  python3 tests/v13_home_back_tests.py --target live      # GitHub Pages 배포본

v12 테스트의 가짜 Firebase(mock RTDB) 환경을 그대로 빌려 씁니다.
살아 있는 DB 에는 테스트 더미 데이터가 한 줄도 쓰이지 않습니다.

검사 항목
  1. 대표실·탕비실·작업실·자료실·순위 모달의 헤더에 `← 첫 화면` 과 하단 복귀 바가 있다
  2. 시트 안쪽을 끝까지 스크롤해도 헤더(✕·← 첫 화면)가 시트 위쪽에 그대로 붙어 있다
  3. `← 첫 화면`(헤더) · `← 첫 화면으로 돌아가기`(하단) · 바깥 배경 · Esc 로 첫 화면 복귀
  4. 내보내기 후에도 시트가 열려 있고 스크롤 위치가 유지되며, 첫 화면으로 돌아올 수 있다
  5. 닫은 뒤 URL 해시가 지워져 새로고침해도 첫 화면(지도)에서 시작한다
  6. 모바일 390px · 키보드/툴바로 보이는 화면이 줄어든 경우(--vvh)에도 헤더가 화면 안에 있다
  7. 콘솔 오류 0건
"""
import argparse
import os
import re
import sys
import time
import traceback
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

import v12_ranking_tests as V                                    # noqa: E402  (mock Firebase·헬퍼 재사용)
import v11_kick_tests as K                                       # noqa: E402  (가짜 presence 헬퍼 재사용)
from playwright.sync_api import sync_playwright                   # noqa: E402

LIVE = "https://tjdfyd6069-png.github.io/joint-assistant-office/"
PORT = V.PORT

RES = V.Result()
check = V.check


def section(name):
    print(f"\n▶ {name}")


def open_page(browser, base, viewport=(1280, 1000)):
    """v12 헬퍼로 페이지를 열되, 콘솔 오류는 이 테스트의 버킷에 모읍니다."""
    return V.open_page(browser, base, viewport=viewport,
                       init_script=V.seed(V.fixture()), console=RES.console)


def run(name, fn, *args):
    try:
        detail = fn(*args) or ""
        RES.ok(name, detail)
        return True
    except Exception as exc:  # noqa: BLE001
        RES.fail(name, f"{type(exc).__name__}: {exc}")
        traceback.print_exc(limit=2)
        return False


# ─────────────────────────── helpers ───────────────────────────

def sheet_rects(page, modal="#room-modal"):
    return page.evaluate("""(sel) => {
      const q = (s) => document.querySelector(sel + ' ' + s) || document.querySelector(s);
      const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect();
        return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left),
                 right: Math.round(r.right), width: Math.round(r.width), height: Math.round(r.height) }; };
      const sheet = document.querySelector(sel + ' .sheet');
      return {
        sheet: box(sheet),
        head: box(sheet && sheet.querySelector('.sheet-head')),
        back: box(sheet && sheet.querySelector('.sheet-back-btn')),
        close: box(sheet && sheet.querySelector('.icon-btn[aria-label="닫기"]')),
        foot: box(sheet && sheet.querySelector('.sheet-foot')),
        home: box(sheet && sheet.querySelector('.sheet-foot .sheet-home')),
        vvh: getComputedStyle(document.documentElement).getPropertyValue('--vvh').trim(),
        winH: window.innerHeight,
      };
    }""", modal)


def sheet_scroll(page, top=None):
    return page.evaluate("""(args) => {
      const b = document.querySelector('#room-modal .sheet-body');
      if (args !== null) b.scrollTop = args;
      return b.scrollTop;
    }""", top)


def is_home(page):
    """첫 화면(사무실 지도)이 보이고 방 시트·순위 창은 닫혀 있는 상태."""
    return page.evaluate("""() => ({
      room: document.querySelector('#room-modal').hidden,
      rank: document.querySelector('#rank-modal').hidden,
      map: !!document.querySelector('#map-card') && document.querySelector('#map-card').getBoundingClientRect().height > 100,
      hash: location.hash,
      scrollY: Math.round(window.scrollY),
      appHidden: document.querySelector('#app').hidden,
    })""")


def open_room(page, room):
    V.open_room(page, room)


def open_rank(page):
    V.open_rank(page)


# ─────────────────────────── test cases ───────────────────────────

def t_header_and_footer_everywhere(browser, base):
    """방·순위 모달 어디를 열어도 헤더 `← 첫 화면` + 하단 복귀 바가 있다"""
    ctx, page = open_page(browser, base)
    try:
        V.wait_app(page)
        page.wait_for_timeout(400)
        for room, label in [("ceo", "대표실"), ("lounge", "탕비실"), ("tasks", "작업실"), ("links", "자료실")]:
            open_room(page, room)
            page.wait_for_timeout(250)
            check(page.locator("#room-modal").is_visible(), f"{label} 시트 열림")
            check(page.locator("#sheet-back").is_visible(), f"{label} 헤더 '← 첫 화면' 보임")
            check(page.locator("#sheet-close").is_visible(), f"{label} 헤더 ✕ 보임")
            check(page.locator("#sheet-home").is_visible(), f"{label} 하단 '첫 화면으로 돌아가기' 보임")
            rects = sheet_rects(page)
            check(rects["back"]["top"] >= rects["sheet"]["top"], f"{label} 헤더 버튼이 시트 안: {rects['back']}")
            check(rects["home"]["bottom"] <= rects["sheet"]["bottom"] + 1, f"{label} 하단 버튼이 시트 안: {rects['home']}")
            check(page.locator("#sheet-home").inner_text().strip().endswith("첫 화면으로 돌아가기"),
                  f"{label} 하단 문구: {page.locator('#sheet-home').inner_text()}")
            page.click("#sheet-back")
            page.wait_for_timeout(250)
            state = is_home(page)
            check(state["room"] and state["map"], f"{label} '← 첫 화면' → 지도 복귀: {state}")

        open_rank(page)
        check(page.locator("#rank-back").is_visible(), "순위 창 헤더 '← 첫 화면'")
        check(page.locator("#rank-home").is_visible(), "순위 창 하단 복귀 바")
        page.click("#rank-back")
        page.wait_for_timeout(250)
        state = is_home(page)
        check(state["rank"] and state["map"], f"순위 '← 첫 화면' → 지도 복귀: {state}")
        return "대표실·탕비실·작업실·자료실·순위 모두 헤더/하단 복귀 버튼 확인"
    finally:
        ctx.close()


def t_sticky_header_on_scroll(browser, base):
    """시트 안쪽을 끝까지 내려도 헤더(✕·← 첫 화면)는 시트 위에 붙어 있다"""
    ctx, page = open_page(browser, base, viewport=(390, 844))
    try:
        V.wait_app(page)
        page.wait_for_timeout(400)
        open_room(page, "ceo")
        page.wait_for_timeout(300)
        top_rects = sheet_rects(page)
        sheet_scroll(page, 10 ** 6)
        page.wait_for_timeout(250)
        bot_rects = sheet_rects(page)
        check(sheet_scroll(page) > 200, f"대표실 안쪽이 실제로 스크롤됨: {sheet_scroll(page)}")
        check(abs(bot_rects["head"]["top"] - top_rects["head"]["top"]) <= 1,
              f"스크롤해도 헤더 위치 그대로: {top_rects['head']['top']} → {bot_rects['head']['top']}")
        check(abs(bot_rects["back"]["top"] - top_rects["back"]["top"]) <= 1,
              f"'← 첫 화면' 위치 그대로: {bot_rects['back']}")
        check(bot_rects["close"]["top"] >= 0 and bot_rects["close"]["bottom"] <= 844,
              f"✕ 가 화면 안: {bot_rects['close']}")
        check(bot_rects["home"]["bottom"] <= 844, f"하단 복귀 바가 화면 안: {bot_rects['home']}")
        page.screenshot(path=os.path.join(HERE, "v13-ceo-mobile-scrolled.png"))
        page.click("#sheet-back")
        page.wait_for_timeout(250)
        state = is_home(page)
        check(state["room"] and state["map"], f"스크롤 끝에서도 '← 첫 화면' 동작: {state}")
        return "헤더 고정(스크롤 0px 이동) · 하단 바 유지 · 복귀 OK"
    finally:
        ctx.close()


def t_close_ways(browser, base):
    """하단 버튼 · 바깥 배경 · Esc 세 가지로 모두 첫 화면 복귀"""
    ctx, page = open_page(browser, base)
    try:
        V.wait_app(page)
        page.wait_for_timeout(400)

        open_room(page, "lounge")
        page.click("#sheet-home")
        page.wait_for_timeout(300)
        state = is_home(page)
        check(state["room"] and state["map"] and state["hash"] == "", f"하단 버튼 복귀: {state}")

        open_room(page, "ceo")
        page.click("#room-modal", position={"x": 6, "y": 6})
        page.wait_for_timeout(250)
        state = is_home(page)
        check(state["room"], f"바깥 배경 클릭 닫기: {state}")

        open_room(page, "ceo")
        page.keyboard.press("Escape")
        page.wait_for_timeout(250)
        state = is_home(page)
        check(state["room"], f"Esc 닫기: {state}")

        open_room(page, "ceo")
        page.click("#sheet-close")
        page.wait_for_timeout(250)
        state = is_home(page)
        check(state["room"], f"✕ 닫기: {state}")
        return "하단 버튼 · 배경 · Esc · ✕ 모두 첫 화면 복귀"
    finally:
        ctx.close()


def t_hash_cleared_after_close(browser, base):
    """닫은 뒤 URL 해시가 지워져 새로고침해도 첫 화면에서 시작"""
    ctx, page = open_page(browser, base)
    try:
        V.wait_app(page)
        page.wait_for_timeout(400)
        open_room(page, "ceo")
        check(page.evaluate("location.hash") == "#ceo", f"방을 열면 해시: {page.evaluate('location.hash')}")
        page.click("#sheet-back")
        page.wait_for_timeout(300)
        check(page.evaluate("location.hash") == "", f"닫으면 해시 제거: {page.evaluate('location.hash')!r}")

        page.reload(wait_until="domcontentloaded")
        V.wait_app(page)
        page.wait_for_timeout(500)
        check(page.locator("#room-modal").is_hidden(), "새로고침 후 대표실이 다시 열리지 않음")
        check(page.locator("#map-card").is_visible(), "새로고침 후 첫 화면(지도)")

        # 딥링크(#lounge)는 그대로 열려야 한다(기존 동작 유지)
        page.goto(base.rstrip("/") + "/#lounge", wait_until="domcontentloaded")
        page.reload(wait_until="domcontentloaded")      # 해시만 바뀔 땐 새로 읽지 않으므로 한 번 더
        V.wait_app(page)
        page.wait_for_timeout(600)
        check(page.locator("#room-modal").is_visible(), "#lounge 딥링크는 그대로 열림")
        page.click("#sheet-close")
        page.wait_for_timeout(250)
        check(page.locator("#room-modal").is_hidden(), "딥링크로 연 방도 닫힘")
        return "해시 정리 · 새로고침 시 첫 화면 · #lounge 딥링크 유지"
    finally:
        ctx.close()


def t_kick_then_home(browser, base, viewport=(1280, 1000)):
    """대표실에서 내보낸 뒤에도 시트가 열려 있고, 첫 화면으로 돌아올 수 있다"""
    ctx, page = open_page(browser, base, viewport=viewport)
    try:
        V.wait_app(page)
        page.wait_for_timeout(400)
        open_room(page, "ceo")
        page.wait_for_timeout(300)
        # 내보내기 줄이 화면 가운데 오도록 스크롤한 뒤(사람이 하는 것처럼) 누릅니다.
        page.evaluate("""() => {
          const b = document.querySelector('#room-modal .sheet-body');
          const row = document.querySelector('#ceo-member-manage .member-row[data-name="제미나이"]');
          b.scrollTop = row.getBoundingClientRect().top - b.getBoundingClientRect().top - 160;
        }""")
        page.wait_for_timeout(200)
        before = sheet_scroll(page)
        V.DIALOGS.clear()
        page.locator('#ceo-member-manage .member-row[data-name="제미나이"] button[data-action="kick"]').dispatch_event("click")
        page.wait_for_timeout(700)
        check(V.DIALOGS and "제미나이" in V.DIALOGS[0], f"내보내기 확인창: {V.DIALOGS}")
        check(page.locator("#room-modal").is_visible(), "내보낸 뒤 시트는 그대로 열려 있음")
        after = sheet_scroll(page)
        check(abs(after - before) <= 4, f"내보낸 뒤 스크롤 위치 유지: {before} → {after}")
        check(page.locator('#ceo-member-manage .member-row[data-name="제미나이"]').count() == 0, "내보낸 멤버는 목록에서 빠짐")
        check(page.locator("#sheet-back").is_visible(), "내보낸 뒤에도 '← 첫 화면' 보임")
        check(page.locator("#sheet-home").is_visible(), "내보낸 뒤에도 하단 복귀 바 보임")

        page.click("#sheet-home")
        page.wait_for_timeout(400)
        state = is_home(page)
        check(state["room"] and state["map"], f"내보낸 뒤 첫 화면 복귀: {state}")
        check(page.evaluate("location.hash") == "", "복귀 후 해시 없음")
        return f"내보내기 → 시트 유지·스크롤 {before}px 유지 → 첫 화면 복귀"
    finally:
        ctx.close()


def t_kick_then_home_mobile(browser, base):
    return t_kick_then_home(browser, base, viewport=(390, 844))


def t_lounge_kick_then_home(browser, base):
    """☕ 탕비실 접속자 목록에서 내보낸 뒤에도 바로 첫 화면으로 돌아올 수 있다(390px)"""
    ctx, page = V.open_page(browser, base, viewport=(390, 844),
                            init_script=V.seed(db=K.presences(("p-bui", "부이", "부이"), ("p-oi", "오이", "오이"))),
                            console=RES.console)
    try:
        V.wait_app(page)
        page.wait_for_function("() => document.querySelectorAll('#lounge-people .person').length >= 3", timeout=8000)
        open_room(page, "lounge")
        page.wait_for_timeout(300)
        V.DIALOGS.clear()
        page.locator('#lounge-people .person[data-name="부이"] button[data-action="kick"]').dispatch_event("click")
        page.wait_for_timeout(700)
        check(V.DIALOGS and "부이" in V.DIALOGS[0], f"탕비실 내보내기 확인창: {V.DIALOGS}")
        check(page.locator('#lounge-people .person[data-name="부이"]').count() == 0, "내보낸 사람은 접속자 목록에서 빠짐")
        check(page.locator("#room-modal").is_visible(), "내보낸 뒤 탕비실 시트는 그대로")
        check(page.locator("#sheet-back").is_visible() and page.locator("#sheet-home").is_visible(),
              "탕비실에서도 헤더·하단 복귀 버튼 보임")
        page.click("#sheet-home")
        page.wait_for_timeout(400)
        state = is_home(page)
        check(state["room"] and state["map"], f"탕비실 내보내기 뒤 첫 화면 복귀: {state}")
        return "탕비실에서 내보내기 → 첫 화면 복귀 OK"
    finally:
        ctx.close()


def t_mobile_small_viewport(browser, base):
    """아이폰 키보드·툴바로 보이는 화면이 줄어도(가로 390 · --vvh 420px) 헤더가 화면 안에 있다"""
    ctx, page = open_page(browser, base, viewport=(390, 844))
    try:
        V.wait_app(page)
        page.wait_for_timeout(400)
        open_room(page, "ceo")
        page.wait_for_timeout(300)
        rects = sheet_rects(page)
        check(rects["vvh"].endswith("px"), f"--vvh 가 실제 화면 높이로 설정됨: {rects['vvh']}")
        check(rects["sheet"]["top"] >= 0, f"390px 에서 시트 윗변이 화면 안: {rects['sheet']['top']}")
        check(rects["close"]["top"] >= 0, f"390px 에서 ✕ 가 화면 안: {rects['close']}")

        # 키보드가 올라와 보이는 화면이 420px 로 줄어든 상황
        page.evaluate("() => document.documentElement.style.setProperty('--vvh', '420px')")
        page.wait_for_timeout(250)
        small = sheet_rects(page)
        check(small["sheet"]["top"] >= 0, f"보이는 화면 420px 에서 시트 윗변: {small['sheet']['top']}")
        check(small["sheet"]["bottom"] <= 420, f"시트가 보이는 화면 안에 들어옴: {small['sheet']}")
        check(small["head"]["top"] >= 0 and small["head"]["bottom"] <= 420,
              f"헤더가 화면 안: {small['head']}")
        check(small["back"]["top"] >= 0 and small["back"]["bottom"] <= 420,
              f"'← 첫 화면' 이 화면 안: {small['back']}")
        check(small["close"]["top"] >= 0 and small["close"]["bottom"] <= 420,
              f"✕ 가 화면 안: {small['close']}")
        check(small["home"]["bottom"] <= 420, f"하단 복귀 바도 화면 안: {small['home']}")
        page.screenshot(path=os.path.join(HERE, "v13-ceo-mobile-keyboard.png"))

        page.click("#sheet-back")          # 실제로 눌리는지(가려지지 않았는지)까지 확인
        page.wait_for_timeout(250)
        state = is_home(page)
        check(state["room"] and state["map"], f"줄어든 화면에서도 '← 첫 화면' 동작: {state}")

        # 키보드가 닫혀 다시 커져도 문제 없음
        page.evaluate("() => document.documentElement.style.setProperty('--vvh', '844px')")
        open_room(page, "lounge")
        page.wait_for_timeout(250)
        check(page.locator("#sheet-home").is_visible(), "다시 연 탕비실 복귀 바 보임")
        return "390px · 보이는 화면 420px 모두 헤더/복귀 바가 화면 안"
    finally:
        ctx.close()


def t_rank_from_ceo_home(browser, base):
    """대표실에서 연 순위 창에서 '← 첫 화면' → 시트까지 함께 닫고 지도로"""
    ctx, page = open_page(browser, base)
    try:
        V.wait_app(page)
        page.wait_for_timeout(400)
        open_room(page, "ceo")
        page.wait_for_timeout(300)
        page.click("#ceo-rank-open")
        page.wait_for_selector("#rank-modal:not([hidden])", timeout=4000)
        page.click("#rank-home")
        page.wait_for_timeout(300)
        state = is_home(page)
        check(state["rank"], f"순위 창 닫힘: {state}")
        check(state["room"], f"대표실 시트도 닫힘: {state}")
        check(state["map"], f"지도(첫 화면)로 복귀: {state}")
        check(page.evaluate("document.body.style.overflow") == "", "스크롤 잠금 해제")
        return "대표실 → 순위 → '← 첫 화면' → 지도 복귀 OK"
    finally:
        ctx.close()


def t_no_stuck_scroll_lock(browser, base):
    """첫 화면으로 돌아온 뒤 스크롤이 잠겨 있지 않다"""
    ctx, page = open_page(browser, base, viewport=(390, 844))
    try:
        V.wait_app(page)
        page.wait_for_timeout(400)
        open_room(page, "ceo")
        page.click("#sheet-home")
        page.wait_for_timeout(300)
        check(page.evaluate("document.body.style.overflow") == "", "body overflow 잠금 해제")
        page.evaluate("window.scrollTo(0, 400)")
        page.wait_for_timeout(250)
        check(page.evaluate("Math.round(window.scrollY)") > 200, f"첫 화면을 정상적으로 스크롤할 수 있음: {page.evaluate('window.scrollY')}")
        return "복귀 후 스크롤 잠금 없음"
    finally:
        ctx.close()


# ─────────────────────────── screenshots ───────────────────────────

def capture_shots(browser, base, suffix):
    section("스크린샷")
    shots = []
    try:
        ctx, page = open_page(browser, base, viewport=(390, 844))
        V.wait_app(page)
        page.wait_for_timeout(600)
        open_room(page, "ceo")
        page.wait_for_timeout(400)
        p1 = os.path.join(HERE, f"v13-ceo-mobile{'-' + suffix if suffix else ''}.png")
        page.screenshot(path=p1)
        shots.append(p1)
        page.evaluate("""() => {
          const b = document.querySelector('#room-modal .sheet-body');
          const row = document.querySelector('#ceo-member-manage .member-row[data-name="제미나이"]');
          b.scrollTop = row.getBoundingClientRect().top - b.getBoundingClientRect().top - 160;
        }""")
        page.wait_for_timeout(250)
        page.locator('#ceo-member-manage .member-row[data-name="제미나이"] button[data-action="kick"]').dispatch_event("click")
        page.wait_for_timeout(700)
        p2 = os.path.join(HERE, f"v13-after-kick-mobile{'-' + suffix if suffix else ''}.png")
        page.screenshot(path=p2)
        shots.append(p2)
        page.click("#sheet-home")
        page.wait_for_timeout(500)
        p3 = os.path.join(HERE, f"v13-home-mobile{'-' + suffix if suffix else ''}.png")
        page.screenshot(path=p3)
        shots.append(p3)
        ctx.close()

        ctx, page = open_page(browser, base, viewport=(1280, 1000))
        V.wait_app(page)
        page.wait_for_timeout(500)
        open_room(page, "ceo")
        page.wait_for_timeout(400)
        p4 = os.path.join(HERE, f"v13-ceo-desktop{'-' + suffix if suffix else ''}.png")
        page.screenshot(path=p4)
        shots.append(p4)
        ctx.close()
        RES.ok("스크린샷 저장", ", ".join(os.path.basename(p) for p in shots))
    except Exception as exc:  # noqa: BLE001
        RES.fail("스크린샷", f"{type(exc).__name__}: {exc}")
    return shots


# ─────────────────────────── live assets ───────────────────────────

def live_assets():
    section("배포 파일 확인 (v13)")
    marks = {
        "index.html": [r"styles\.css\?v=\d+", r"app\.js\?v=\d+", 'id="sheet-back"', 'id="sheet-home"',
                       'id="rank-back"', 'id="rank-home"', 'class="sheet-foot"'],
        "app.js": ["goHome", "clearRoomHash", "syncViewport", "keepSheetScroll", "sheet-back", "sheet-home"],
        "styles.css": ["sheet-back-btn", "sheet-foot", "sheet-head", "sticky", "vvh"],
    }
    for path in ["", "app.js?v=13", "styles.css?v=13", "config.js?v=13"]:
        name = "index.html" if not path else path.split("?")[0]
        url = urllib.parse.urljoin(LIVE, path) if path else LIVE
        try:
            req = urllib.request.Request(url, headers={"Cache-Control": "no-cache", "Pragma": "no-cache"})
            with urllib.request.urlopen(req, timeout=25) as r:
                status, body = r.status, r.read().decode("utf-8", "replace")
        except Exception as exc:  # noqa: BLE001
            RES.fail(f"HTTP {path or 'index'}", str(exc))
            continue
        missing = [m for m in marks.get(name, []) if not re.search(m, body)]
        if missing:
            RES.fail(f"HTTP {status} {path or 'index'}", f"빠진 표식: {missing}")
        else:
            RES.ok(f"HTTP {status} {path or 'index'}", f"{len(body)} bytes · v13 표식 확인")


def t_live_pin_entry(browser, base):
    """배포본 ?pin=2026 바로 입장 후에도 첫 화면 복귀가 동작 (데이터는 가짜 DB)"""
    ctx, page = open_page(browser, base.rstrip("/") + "/?pin=2026")
    try:
        V.wait_app(page)
        page.wait_for_timeout(500)
        check(page.locator("#rank-btn").is_visible(), "?pin=2026 입장")
        open_room(page, "ceo")
        page.wait_for_timeout(300)
        check(page.locator("#sheet-back").is_visible(), "배포본 대표실 '← 첫 화면'")
        page.click("#sheet-back")
        page.wait_for_timeout(300)
        state = is_home(page)
        check(state["room"] and state["map"], f"배포본에서 첫 화면 복귀: {state}")
        return "배포본 ?pin=2026 입장 → 대표실 → 첫 화면 OK"
    finally:
        ctx.close()


# ─────────────────────────── main ───────────────────────────

def run_suite(browser, base):
    section("1. 모든 방·순위 모달의 복귀 버튼")
    run("헤더/하단 복귀 버튼", t_header_and_footer_everywhere, browser, base)
    section("2. 스크롤해도 헤더 고정")
    run("헤더 고정", t_sticky_header_on_scroll, browser, base)
    section("3. 닫는 방법(하단·배경·Esc·✕)")
    run("닫기 4가지", t_close_ways, browser, base)
    section("4. 해시 정리 · 새로고침")
    run("해시/새로고침", t_hash_cleared_after_close, browser, base)
    section("5. 내보내기 후 첫 화면 복귀(데스크톱)")
    run("내보내기→복귀", t_kick_then_home, browser, base)
    section("6. 내보내기 후 첫 화면 복귀(모바일 390px)")
    run("내보내기→복귀 390px", t_kick_then_home_mobile, browser, base)
    section("6-1. 탕비실에서 내보내기 후 복귀(390px)")
    run("탕비실 내보내기→복귀", t_lounge_kick_then_home, browser, base)
    section("7. 모바일 줄어든 화면(키보드)")
    run("390px·--vvh 420px", t_mobile_small_viewport, browser, base)
    section("8. 대표실에서 연 순위 창")
    run("순위 '← 첫 화면'", t_rank_from_ceo_home, browser, base)
    section("9. 복귀 후 스크롤 잠금 없음")
    run("스크롤 잠금 해제", t_no_stuck_scroll_lock, browser, base)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--target", choices=["local", "live"], default="local")
    ap.add_argument("--no-shots", action="store_true", help="스크린샷 생략")
    args = ap.parse_args()

    srv = None
    if args.target == "local":
        srv = V.Server(ROOT)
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
                section("10. 배포본 ?pin=2026 입장")
                run("?pin=2026 입장", t_live_pin_entry, browser, LIVE)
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
