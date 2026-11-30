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

export const STATUSES = [
  { id: 'todo',  label: '대기' },
  { id: 'doing', label: '진행 중' },
  { id: 'done',  label: '완료' },
];
