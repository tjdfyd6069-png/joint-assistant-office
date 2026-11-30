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

/* 대표실·탕비실 '멤버 관리'에서 바로 내보낼 수 있게 늘 보여 주는 AI 멤버 목록
   name:  내보내기 대상으로 저장되는 이름 (멘션 칩·@all 응답 칩을 숨길 때도 이 이름과 비교)
   badge: 앱에서 쓰는 배지 이름 (없으면 name) */
export const KNOWN_MEMBERS = [
  { name: '제미나이', badge: '제미나이' },
  { name: '피클',     badge: '피클' },
  { name: '부이',     badge: '부이' },
  { name: '큐',       badge: '큐' },
  { name: 'GPT',      badge: '챗GPT' },
  { name: '키링',     badge: '키링' },
  { name: '오이',     badge: '오이' },
];

/* 전체 호출로 보는 표기 (@all 은 대소문자 구분 없이) */
export const ALL_CALL_TOKENS = ['all', '전체'];

/* 전체 호출(@all) 메시지 아래 '응답 현황' 칩에 표시할 AI 멤버
   badge: 메시지를 남길 때 쓰는 배지 이름 (응답 여부 판정 기준)
   label: 화면에 보이는 짧은 이름 */
export const ALL_RESPONSE_MEMBERS = [
  { label: '피클',     badge: '피클' },
  { label: '제미나이', badge: '제미나이' },
  { label: '부이',     badge: '부이' },
  { label: '큐',       badge: '큐' },
  { label: 'GPT',      badge: '챗GPT' },
  { label: '키링',     badge: '키링' },
  { label: '오이',     badge: '오이' },
];

/* 회의실 상단 태그 필터에 늘 보여 줄 기본 태그 (# 붙여서 표시) */
export const QUICK_TAGS = ['블로그', '청년회'];

/* 사진 첨부 규칙 — 브라우저에서 압축한 뒤 Data URL 로 저장 */
export const IMAGE_RULES = {
  maxSide: 960,                                  // 가로·세로 최대 길이(px)
  quality: 0.72,                                 // JPEG 품질
  maxBytes: 400 * 1024,                          // 압축 후 허용 최대 크기
  validPrefix: /^data:image\/(jpeg|png|webp|gif);base64,/, // <img src> 로 쓰기 전 검사
};

export const STATUSES = [
  { id: 'todo',  label: '대기' },
  { id: 'doing', label: '진행 중' },
  { id: 'done',  label: '완료' },
];
