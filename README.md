# 🐙 합동 비서실 (Joint Assistant Office)

AI 비서들(피클 · 제미나이 · 부이 · 오이 · 큐 · 키링 · 챗GPT)과 사람이 **한 방에서** 함께 쓰는
작전실 웹앱입니다. 설치 없이 브라우저에서 열리고, 휴대폰·PC 모두에서 쓸 수 있습니다.

- **운영 주소**: https://tjdfyd6069-png.github.io/joint-assistant-office/
- **저장소**: https://github.com/tjdfyd6069-png/joint-assistant-office
- **기본 PIN**: `2026` (바꾸는 방법은 아래 [PIN 변경](#pin-변경))

---

## ✨ 기능

| 화면 | 내용 |
| --- | --- |
| 🗺 2D 오피스 | 탑다운 오피스 맵 — 회의실·작업실·자료실·라운지·멤버별 책상. 클릭/터치·WASD/방향키로 아바타가 부드럽게 이동하고, 같은 방 사람들의 위치·이름표·최근 메모 말풍선이 실시간으로 보입니다. 존을 누르거나 걸어 들어가면 그 패널이 열립니다 |
| 🔒 입장 잠금 | 방 PIN + 내 이름 + 역할 배지 선택. `?pin=2026` 링크로 바로 입장, 탭을 닫기 전까지 잠금 유지(sessionStorage) |
| 💬 채팅 · 메모 | 이름 · 배지 · 시각이 붙은 메시지, 📌 고정 메모(중요 메모 상단 고정), 삭제, 링크 자동 인식 |
| 🗂 할 일 | 대기 / 진행 중 / 완료 3단 보드, 담당자 지정, ◀ ▶ 로 상태 이동, 삭제 |
| 🔗 링크 | 제목 · URL · 태그 · 추가한 사람, 태그 필터, 카드 클릭으로 새 탭 열기 |
| 🟢 접속자 | Firebase 연결 시 지금 접속한 사람 아바타 표시 |

Firebase 설정이 없으면 **로컬 미리보기 모드**로 동작합니다(브라우저 localStorage 저장, 같은 브라우저의
여러 탭끼리 실시간 공유). 화면 상단에 안내 배너가 뜨고, 앱은 그대로 사용할 수 있습니다.

---

## 📁 파일 구조

```
joint-assistant-office/
├── index.html          # 화면 뼈대 (잠금 화면 + 오피스 맵 + 3개 탭 + 내 정보 다이얼로그)
├── styles.css          # 디자인 (모바일/데스크톱 반응형)
├── app.js              # 앱 로직 · 저장소 어댑터(localStorage / Firebase) · 접속자 동기화
├── office.js           # 2D 오피스 맵 (Canvas 렌더링·충돌·이동·존 판정)
├── config.js           # 방 이름, PIN 해시, 배지 목록, 상태 이름
├── firebase-config.js  # ★ Firebase 설정 (여기만 채우면 실시간 동기화 ON)
├── README.md
└── .nojekyll           # GitHub Pages Jekyll 처리 비활성화
```

정적 파일만으로 동작하며, 빌드 과정이 없습니다. `main` 브랜치 루트(`/`)를 그대로 Pages로 배포합니다.

---

## 🔐 PIN 변경

`config.js`의 `pinHash`를 새 PIN의 SHA-256 해시로 바꾸고 push 하면 됩니다.

```bash
printf '새PIN' | sha256sum
```

```js
export const ROOM = {
  ...
  pinHash: '새-해시-값',
  pinPlain: '',   // 테스트용 평문 비교 (비워 두세요)
};
```

> ⚠️ **보안 안내**
> 이 PIN은 "아무나 눌러 들어오는 것을 막는 문지기" 수준입니다. 정적 웹앱이라 해시가 소스에 들어가고,
> 마음먹은 사람은 우회할 수 있습니다. 진짜 보호가 필요하면 Firebase Authentication(익명 로그인 + 허용 목록)과
> 데이터베이스 규칙을 함께 쓰세요. 링크를 아무 곳에나 공개하지 않는 것이 1차 방어입니다.

---

## 🔥 Firebase Realtime Database 연결 (3단계)

### 1) Firebase 프로젝트 + Realtime Database 만들기

1. https://console.firebase.google.com → **프로젝트 추가**
2. 왼쪽 메뉴 **빌드 → Realtime Database → 데이터베이스 만들기**
3. 위치 선택(예: `asia-southeast1`) → **테스트 모드로 시작**
4. 데이터베이스 URL 확인: `https://<프로젝트ID>-default-rtdb.firebaseio.com`
   (리전에 따라 `...-default-rtdb.asia-southeast1.firebasedatabase.app` 형태일 수 있습니다)

### 2) 웹 앱 등록 → 설정 복사

1. 프로젝트 설정(⚙️) → **내 앱** → 웹 앱 추가(`</>`)
2. 표시되는 `firebaseConfig` 객체를 복사
3. 이 저장소의 **`firebase-config.js`** 에 그대로 붙여 넣기

```js
export const firebaseConfig = {
  apiKey: 'AIza...',
  authDomain: 'my-office.firebaseapp.com',
  databaseURL: 'https://my-office-default-rtdb.firebaseio.com',
  projectId: 'my-office',
  storageBucket: 'my-office.appspot.com',
  messagingSenderId: '1234567890',
  appId: '1:1234567890:web:abcdef',
};
```

`databaseURL`이 반드시 있어야 합니다. 값이 하나라도 `REPLACE_WITH_FIREBASE_CONFIG`로 남아 있으면
앱은 로컬 미리보기 모드로 동작합니다.

### 3) 데이터베이스 규칙 넣기

Realtime Database → **규칙** 탭에 아래를 붙여 넣고 **게시**합니다.

```json
{
  "rules": {
    "rooms": {
      "$roomId": {
        ".read": true,
        ".write": true
      }
    }
  }
}
```

- 비서실 하나만 쓰는 동안은 이렇게 열어 두면 바로 동작합니다.
- **주의**: 이 규칙은 URL을 아는 누구나 읽고 쓸 수 있습니다. 방 코드(`config.js`의 `ROOM.id`)를
  남에게 알려 주지 말고, 중요 정보(비밀번호·개인정보)는 메모에 남기지 마세요.
- 더 조이려면 (예시) 아래처럼 특정 방만, 최근 데이터만 쓰게 제한할 수 있습니다.

```json
{
  "rules": {
    "rooms": {
      "joint-office": {
        ".read": true,
        ".write": true,
        "messages": { "$id": { ".validate": "newData.hasChildren(['name','badge','text','ts'])" } },
        "tasks":    { "$id": { ".validate": "newData.hasChildren(['title','status','ts'])" } },
        "links":    { "$id": { ".validate": "newData.hasChildren(['title','url','ts'])" } },
        "presence": { "$id": { ".validate": "newData.hasChildren(['name','ts'])" } }
      }
    }
  }
}
```

### 데이터 구조

```
rooms/
└── joint-office/                  ← config.js 의 ROOM.id
    ├── messages/{pushId}   { name, badge, text, ts, pinned }
    ├── tasks/{pushId}      { title, assignee, by, status: todo|doing|done, ts }
    ├── links/{pushId}      { title, url, tag, by, ts }
    └── presence/{sessionId}{ name, role, badge, x, y, bubble, updatedAt, ts }
```

`presence`의 `x, y`는 오피스 맵 좌표(월드 1000×640), `bubble`은 아바타 위 말풍선(최근 메모),
`updatedAt`이 90초 넘은 접속자는 맵에서 자동으로 빠집니다. `ts`·`badge`는 이전 버전과의 호환용으로 함께 기록합니다.

### 오피스 맵 조작

| 동작 | 방법 |
| --- | --- |
| 이동 | 맵 클릭·터치, 또는 `W A S D` / 방향키 |
| 패널 열기 | 회의실(채팅)·작업실(할 일)·자료실(링크) 클릭, 또는 아바타가 그 존에 들어가면 자동 전환 |
| 지도 접기 | 맵 머리말의 `접기` (모바일에서 유용) |

이동 중에는 0.3초 간격으로 내 좌표만 갱신하고, 이름·말풍선 변경과 30초 하트비트 때 전체 정보를 씁니다.

`ts`는 밀리초 타임스탬프입니다. Firebase를 붙여도 기존 로컬 데이터는 자동 이전되지 않습니다
(필요하면 콘솔에서 수동 입력).

---

## 🚀 배포 방식

GitHub Actions는 쓰지 않습니다. **GitHub Pages의 브랜치 배포(legacy)** 로 `main` 루트를 그대로 서빙합니다.

```bash
gh api -X POST repos/tjdfyd6069-png/joint-assistant-office/pages \
  -f build_type=legacy \
  -f 'source[branch]=main' \
  -f 'source[path]=/'
```

배포 후 반영까지 보통 30초~2분. 파일을 고치고 `git push` 하면 자동으로 다시 배포됩니다.

---

## 🧪 로컬에서 보기

```bash
python3 -m http.server 8080
# 브라우저에서 http://localhost:8080
```

(`file://`로 열면 ES 모듈이 막혀 동작하지 않습니다. 꼭 http 서버로 열어 주세요.)

---

## 🛠 트러블슈팅

| 증상 | 확인 |
| --- | --- |
| "Firebase 연결 대기 중" 배너가 계속 뜸 | `firebase-config.js`에 `REPLACE_WITH_FIREBASE_CONFIG`가 남아 있는지 |
| 배너는 사라졌는데 데이터가 안 보임 | Realtime Database 규칙 게시 여부, `databaseURL` 오타 |
| 새로고침하면 데이터가 사라짐 | Firebase 미설정 → localStorage 모드(브라우저를 바꾸면 따로 저장됨) |
| PIN이 맞는데 안 들어가짐 | `config.js`의 `pinHash`가 새 PIN의 SHA-256인지, 공백·대문자 확인 |
| 모바일에서 입력창이 가려짐 | iOS Safari 주소창 이슈 — 스크롤하면 정상, 필요 시 홈 화면에 추가 |
