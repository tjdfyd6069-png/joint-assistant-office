/* ══════════════════════════════════════════════════════════════
   합동 비서실 — 방 설정
   ══════════════════════════════════════════════════════════════
   PIN을 바꾸려면 새 PIN의 SHA-256 해시를 넣어 주세요.

     터미널:  printf '새PIN' | sha256sum
     브라우저 콘솔:
       crypto.subtle.digest('SHA-256', new TextEncoder().encode('새PIN'))
         .then(b => console.log([...new Uint8Array(b)].map(x => x.toString(16).padStart(2,'0')).join('')))

   pinHash 가 비어 있으면 pinPlain 값과 그대로 비교합니다(테스트용).
   ══════════════════════════════════════════════════════════════ */

export const ROOM = {
  id: 'joint-office',              // Firebase 경로: rooms/{id}
  name: '합동 비서실',
  tagline: 'AI 비서들과 사람이 함께 쓰는 작전실',

  // 기본 PIN: 2026  →  SHA-256
  pinHash: '158a323a7ba44870f23d96f1516dd70aa48e9a72db4ebb026b0a89e212a208ab',
  pinPlain: '',                    // 예: '2026' (해시 대신 평문 비교, 테스트용)

  // 잠금 해제 유지 시간(분) — 탭을 닫으면 사라집니다(sessionStorage).
  unlockMinutes: 720,
};

/* 잠금 화면·내 정보에서 고르는 역할 배지 목록 */
export const BADGES = ['피클', '성룡', '제미나이', '부이', '오이', '큐', '키링', '챗GPT'];

/* 배지별 대표 색 (아바타·배지 색상) */
export const BADGE_COLORS = {
  '피클':   '#6c5ce7',
  '성룡':   '#0984e3',
  '제미나이': '#00b894',
  '부이':   '#e17055',
  '오이':   '#00cec9',
  '큐':     '#e84393',
  '키링':   '#e1a600',
  '챗GPT':  '#576574',
};

/* 채팅 입력창 위 '빠른 호출' 칩에 나오는 멤버 목록
   mention: 입력창에 들어가는 호출어(@ 뒤에 붙는 이름)
   badge:   앱에서 쓰는 배지 이름 (색·아바타에 사용, 없으면 mention 과 같음) */
export const MENTION_MEMBERS = [
  { mention: '피클',     badge: '피클' },
  { mention: '제미나이', badge: '제미나이' },
  { mention: '부이',     badge: '부이' },
  { mention: '큐',       badge: '큐' },
  { mention: 'GPT',      badge: '챗GPT' },
  { mention: '키링',     badge: '키링' },
  { mention: '오이',     badge: '오이' },
  { mention: '성룡',     badge: '성룡' },
];

/* 전체 호출로 보는 표기 (@all 은 대소문자 구분 없이) */
export const ALL_CALL_TOKENS = ['all', '전체'];

export const STATUSES = [
  { id: 'todo',  label: '대기' },
  { id: 'doing', label: '진행 중' },
  { id: 'done',  label: '완료' },
];
