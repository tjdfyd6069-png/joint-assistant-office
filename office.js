/* ══════════════════════════════════════════════════════════════
   합동 비서실 — 2D 오피스 맵 (Canvas)
   - 정적 배경은 오프스크린 레이어에 한 번만 그리고, 아바타만 매 프레임
   - 월드 좌표 1000×640, 화면 크기에 맞춰 letterbox (레티나 DPR 대응)
   - 클릭/터치 이동 + WASD/방향키 + 존(회의실·작업실·자료실) 감지
   ══════════════════════════════════════════════════════════════ */

export const WORLD = { w: 1000, h: 640 };
const WALL = 18;
const FLOOR = { x: WALL, y: WALL, w: WORLD.w - WALL * 2, h: WORLD.h - WALL * 2 };
export const AVATAR_R = 12;
const SPEED = 205; // world units / sec

export const ZONES = [
  { id: 'tasks',   label: '🗂 작업실', emoji: '🗂', x: 34,  y: 92,  w: 300, h: 244, tab: 'tasks', tint: '#e6f1ff', edge: '#a9cdf7' },
  { id: 'meeting', label: '💬 회의실', emoji: '💬', x: 350, y: 92,  w: 300, h: 244, tab: 'chat',  tint: '#efe9ff', edge: '#c2b0f5' },
  { id: 'links',   label: '🔗 자료실', emoji: '🔗', x: 666, y: 92,  w: 300, h: 244, tab: 'links', tint: '#fff2df', edge: '#f3c98a' },
  { id: 'desksA',  label: '🪑 자리',   emoji: '🪑', x: 34,  y: 368, w: 300, h: 226, tint: '#f3efe6', edge: '#ded4c1' },
  { id: 'lounge',  label: '🛋 라운지', emoji: '🛋', x: 350, y: 368, w: 300, h: 226, tint: '#e6f9ef', edge: '#a9e2c6' },
  { id: 'desksB',  label: '',          emoji: '🪑', x: 666, y: 368, w: 300, h: 226, tint: '#f3efe6', edge: '#ded4c1' },
];

export const ZONE_TAB = { meeting: 'chat', tasks: 'tasks', links: 'links' };

/* ───────────── 가구 배치 (그리기 = 충돌 동일 좌표) ───────────── */

const MEET_TABLE = { cx: 500, cy: 228, rx: 92, ry: 50 };
const MEET_BOX = { x: 408, y: 178, w: 184, h: 100 };
const KANBAN = { x: 56, y: 100, w: 128, h: 62 };
const TASK_DESKS = [
  { x: 56, y: 196, w: 110, h: 56 },
  { x: 196, y: 196, w: 110, h: 56 },
];
const SHELVES = [
  { x: 686, y: 100, w: 132, h: 40 },
  { x: 838, y: 100, w: 112, h: 40 },
];
const ARCHIVE = { x: 700, y: 196, w: 196, h: 58 };
const SOFA = { x: 356, y: 520, w: 148, h: 58 };
const CTABLE = { x: 540, y: 400, w: 84, h: 44 };

const DESK_W = 112;
const DESK_H = 44;
const MEMBER_DESKS = [
  { x: 44, y: 382, role: '피클' },
  { x: 44, y: 434, role: '성룡' },
  { x: 44, y: 486, role: '제미나이' },
  { x: 44, y: 538, role: '부이' },
  { x: 844, y: 382, role: '오이' },
  { x: 844, y: 434, role: '큐' },
  { x: 844, y: 486, role: '키링' },
  { x: 844, y: 538, role: '챗GPT' },
];

/* 접속자가 좌표를 아직 안 보냈을 때 앉히는 자리 (책상 앞 통로) */
export const DESK_SEATS = MEMBER_DESKS.map((d) => ({
  role: d.role,
  name: d.role,
  x: d.x < 500 ? d.x + DESK_W + 42 : d.x - 42,
  y: d.y + DESK_H / 2,
}));

const OBSTACLES = [
  { ...MEET_BOX, kind: 'table' },
  { ...KANBAN, kind: 'board' },
  ...TASK_DESKS.map((d) => ({ ...d, kind: 'desk' })),
  ...SHELVES.map((s) => ({ ...s, kind: 'shelf' })),
  { ...ARCHIVE, kind: 'atable' },
  { ...SOFA, kind: 'sofa' },
  { ...CTABLE, kind: 'ctable' },
  ...MEMBER_DESKS.map((d) => ({ x: d.x, y: d.y, w: DESK_W, h: DESK_H, kind: 'mdesk' })),
];

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function zoneAtPoint(x, y) {
  for (const z of ZONES) {
    if (x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h) return z;
  }
  return null;
}

function collides(x, y, r = AVATAR_R) {
  if (x - r < FLOOR.x || y - r < FLOOR.y || x + r > FLOOR.x + FLOOR.w || y + r > FLOOR.y + FLOOR.h) return true;
  for (const o of OBSTACLES) {
    const cx = clamp(x, o.x, o.x + o.w);
    const cy = clamp(y, o.y, o.y + o.h);
    if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) return true;
  }
  return false;
}

/* ───────────── 그리기 헬퍼 ───────────── */

function rr(ctx, x, y, w, h, r) {
  const rad = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function plant(ctx, x, y, s = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = '#c98a63';
  rr(ctx, -8 * s, 0, 16 * s, 12 * s, 3);
  ctx.fill();
  ctx.fillStyle = '#b3744f';
  rr(ctx, -8 * s, 0, 16 * s, 4 * s, 2);
  ctx.fill();
  const leaves = [
    [-9, -12, 8, '#57b894'],
    [0, -18, 9, '#68c9a4'],
    [9, -12, 8, '#4ea686'],
    [-4, -8, 7, '#7ad3b0'],
  ];
  for (const [lx, ly, r, c] of leaves) {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.ellipse(lx * s, ly * s, r * s * 0.8, r * s, -0.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function chair(ctx, x, y, size = 14, color = '#8f9bb5') {
  ctx.fillStyle = color;
  rr(ctx, x - size / 2, y - size / 2, size, size, 4);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.45)';
  rr(ctx, x - size / 2 + 2, y - size / 2 + 2, size - 4, size * 0.35, 3);
  ctx.fill();
}

function monitor(ctx, x, y, w, h, screen = '#2f3757') {
  ctx.fillStyle = '#3b3f5c';
  rr(ctx, x - 3, y - 3, w + 6, h + 6, 4);
  ctx.fill();
  ctx.fillStyle = screen;
  rr(ctx, x, y, w, h, 3);
  ctx.fill();
}

/* ───────────── 정적 레이어 ───────────── */

function drawFloorAndWalls(ctx) {
  ctx.fillStyle = '#f8f2e8';
  ctx.fillRect(0, 0, WORLD.w, WORLD.h);

  for (let y = FLOOR.y; y < FLOOR.y + FLOOR.h; y += 14) {
    ctx.fillStyle = Math.floor((y - FLOOR.y) / 14) % 2 === 0 ? 'rgba(214, 190, 158, .16)' : 'rgba(255, 255, 255, .30)';
    ctx.fillRect(FLOOR.x, y, FLOOR.w, 14);
  }
  ctx.strokeStyle = 'rgba(196, 170, 136, .28)';
  ctx.lineWidth = 1;
  for (let y = FLOOR.y + 28; y < FLOOR.y + FLOOR.h; y += 28) {
    ctx.beginPath();
    ctx.moveTo(FLOOR.x, y);
    ctx.lineTo(FLOOR.x + FLOOR.w, y);
    ctx.stroke();
  }

  ctx.fillStyle = '#e9e0d2';
  ctx.fillRect(0, 0, WORLD.w, WALL);
  ctx.fillRect(0, WORLD.h - WALL, WORLD.w, WALL);
  ctx.fillRect(0, 0, WALL, WORLD.h);
  ctx.fillRect(WORLD.w - WALL, 0, WALL, WORLD.h);
  ctx.strokeStyle = 'rgba(180, 162, 136, .85)';
  ctx.lineWidth = 2;
  ctx.strokeRect(WALL, WALL, WORLD.w - WALL * 2, WORLD.h - WALL * 2);
  ctx.fillStyle = 'rgba(255,255,255,.5)';
  ctx.fillRect(WALL, WALL, WORLD.w - WALL * 2, 4);
}

function drawZones(ctx) {
  for (const z of ZONES) {
    ctx.save();
    ctx.globalAlpha = 0.9;
    rr(ctx, z.x, z.y, z.w, z.h, 18);
    ctx.fillStyle = z.tint;
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.setLineDash([7, 6]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = z.edge;
    rr(ctx, z.x + 1, z.y + 1, z.w - 2, z.h - 2, 17);
    ctx.stroke();
    ctx.restore();
  }
}

function drawMeeting(ctx) {
  // 테이블 그림자 + 상판
  ctx.save();
  ctx.shadowColor = 'rgba(60,44,100,.18)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 6;
  ctx.beginPath();
  ctx.ellipse(MEET_TABLE.cx, MEET_TABLE.cy, MEET_TABLE.rx, MEET_TABLE.ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#e4d7ff';
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  ctx.ellipse(MEET_TABLE.cx, MEET_TABLE.cy - 4, MEET_TABLE.rx, MEET_TABLE.ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#efe6ff';
  ctx.fill();
  ctx.strokeStyle = '#c9b6f2';
  ctx.lineWidth = 3;
  ctx.stroke();

  // 서류 · 노트북 · 컵
  ctx.fillStyle = '#fff';
  rr(ctx, 462, 206, 34, 24, 4);
  ctx.fill();
  ctx.fillStyle = '#d6d9ea';
  for (let i = 0; i < 3; i++) ctx.fillRect(466, 211 + i * 5, 26, 2);
  ctx.fillStyle = '#4a4560';
  rr(ctx, 506, 204, 34, 22, 3);
  ctx.fill();
  ctx.fillStyle = '#9fe3c6';
  rr(ctx, 509, 207, 28, 16, 2);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(552, 236, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#d9d2ef';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // 의자
  const seats = [];
  for (let i = 0; i < 4; i++) seats.push([432 + i * 46, 166]);
  for (let i = 0; i < 4; i++) seats.push([432 + i * 46, 292]);
  seats.push([394, 214], [394, 252], [606, 214], [606, 252]);
  for (const [sx, sy] of seats) chair(ctx, sx, sy, 15, '#9a8fc9');

  // 화이트보드
  ctx.fillStyle = '#ffffff';
  rr(ctx, 424, 100, 152, 42, 5);
  ctx.fill();
  ctx.strokeStyle = '#c9c3d8';
  ctx.lineWidth = 2;
  ctx.stroke();
  const notes = [
    ['#ffe9a8', 434, 108],
    ['#ffd3e0', 470, 108],
    ['#cfe9ff', 506, 108],
    ['#d8f7e4', 542, 108],
  ];
  for (const [c, nx, ny] of notes) {
    ctx.fillStyle = c;
    rr(ctx, nx, ny, 26, 24, 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(80,70,110,.35)';
    ctx.fillRect(nx + 4, ny + 7, 18, 2);
    ctx.fillRect(nx + 4, ny + 13, 13, 2);
  }
  ctx.fillStyle = '#b9b2c9';
  ctx.fillRect(424, 142, 152, 3);
}

function drawTasks(ctx) {
  // 칸반 보드
  ctx.save();
  ctx.shadowColor = 'rgba(40,60,110,.18)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = '#39405e';
  rr(ctx, KANBAN.x, KANBAN.y, KANBAN.w, KANBAN.h, 6);
  ctx.fill();
  ctx.restore();

  const cols = [
    ['#8fb7ff', KANBAN.x + 8],
    ['#c0a9ff', KANBAN.x + 48],
    ['#8ee6bd', KANBAN.x + 88],
  ];
  for (const [c, cx] of cols) {
    ctx.fillStyle = 'rgba(255,255,255,.12)';
    rr(ctx, cx, KANBAN.y + 8, 32, 46, 3);
    ctx.fill();
    ctx.fillStyle = c;
    for (let i = 0; i < 3; i++) {
      rr(ctx, cx + 4, KANBAN.y + 14 + i * 12, 24, 8, 2);
      ctx.fill();
    }
  }

  // 책상 2개
  for (const d of TASK_DESKS) {
    ctx.save();
    ctx.shadowColor = 'rgba(90,70,40,.16)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = '#e8c9a1';
    rr(ctx, d.x, d.y, d.w, d.h, 7);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#d9b183';
    rr(ctx, d.x, d.y, d.w, 12, 6);
    ctx.fill();

    monitor(ctx, d.x + 14, d.y + 18, 32, 22);
    ctx.fillStyle = '#7fd4ff';
    ctx.fillRect(d.x + 18, d.y + 23, 11, 2);
    ctx.fillRect(d.x + 18, d.y + 28, 19, 2);

    ctx.fillStyle = '#fff';
    rr(ctx, d.x + 56, d.y + 22, 20, 16, 2);
    ctx.fill();
    ctx.fillStyle = '#ffd9a8';
    ctx.beginPath();
    ctx.arc(d.x + 88, d.y + 30, 5, 0, Math.PI * 2);
    ctx.fill();

    chair(ctx, d.x + d.w / 2, d.y + d.h + 14, 16, '#8f9bb5');
  }

  plant(ctx, 314, 302, 1.1);
}

function drawLinks(ctx) {
  for (const s of SHELVES) {
    ctx.fillStyle = '#b98a5e';
    rr(ctx, s.x, s.y, s.w, s.h, 5);
    ctx.fill();
    ctx.fillStyle = '#e7d3b8';
    for (let r = 0; r < 2; r++) {
      rr(ctx, s.x + 5, s.y + 6 + r * 17, s.w - 10, 12, 2);
      ctx.fill();
    }
    const books = ['#e9736f', '#6fa8dc', '#f2c04f', '#7ed3a6', '#b48ce0', '#ff9f7a', '#5fc9c1'];
    for (let r = 0; r < 2; r++) {
      const count = Math.floor((s.w - 16) / 9);
      for (let i = 0; i < count; i++) {
        ctx.fillStyle = books[(i + r + s.x) % books.length];
        ctx.fillRect(s.x + 8 + i * 9, s.y + 7 + r * 17, 6, 10);
      }
    }
  }

  // 아카이브 테이블
  ctx.save();
  ctx.shadowColor = 'rgba(90,70,40,.16)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = '#e8c9a1';
  rr(ctx, ARCHIVE.x, ARCHIVE.y, ARCHIVE.w, ARCHIVE.h, 8);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#d9b183';
  rr(ctx, ARCHIVE.x, ARCHIVE.y, ARCHIVE.w, 13, 7);
  ctx.fill();

  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = i % 2 ? '#ffffff' : '#f3f7ff';
    rr(ctx, ARCHIVE.x + 16, ARCHIVE.y + 18 + i * 3, 36, 26, 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(120,130,160,.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(ARCHIVE.x + 16, ARCHIVE.y + 18 + i * 3, 36, 26);
  }
  const binders = ['#e9736f', '#6fa8dc', '#7ed3a6'];
  binders.forEach((c, i) => {
    ctx.fillStyle = c;
    rr(ctx, ARCHIVE.x + 68 + i * 14, ARCHIVE.y + 18, 12, 30, 2);
    ctx.fill();
  });

  // 스탠드 조명
  ctx.strokeStyle = '#7c7f96';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(ARCHIVE.x + 172, ARCHIVE.y + 50);
  ctx.lineTo(ARCHIVE.x + 172, ARCHIVE.y + 20);
  ctx.lineTo(ARCHIVE.x + 156, ARCHIVE.y + 14);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255, 220, 140, .30)';
  ctx.beginPath();
  ctx.arc(ARCHIVE.x + 152, ARCHIVE.y + 16, 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffd98a';
  ctx.beginPath();
  ctx.arc(ARCHIVE.x + 152, ARCHIVE.y + 16, 9, 0, Math.PI * 2);
  ctx.fill();

  plant(ctx, 938, 300, 1.05);
}

function drawLounge(ctx) {
  // 러그
  ctx.save();
  ctx.globalAlpha = 0.75;
  rr(ctx, 404, 396, 192, 150, 22);
  ctx.fillStyle = '#d6f2e3';
  ctx.fill();
  ctx.restore();

  // 소파 (좌하단)
  ctx.save();
  ctx.shadowColor = 'rgba(40,90,70,.18)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 5;
  ctx.fillStyle = '#8fd6b4';
  rr(ctx, SOFA.x, SOFA.y, SOFA.w, SOFA.h, 16);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#a8e4c7';
  rr(ctx, SOFA.x + 6, SOFA.y + 6, SOFA.w - 12, 24, 11);
  ctx.fill();
  ctx.fillStyle = '#7cc9a5';
  rr(ctx, SOFA.x + 10, SOFA.y + 18, (SOFA.w - 28) / 2, 32, 9);
  ctx.fill();
  rr(ctx, SOFA.x + 18 + (SOFA.w - 28) / 2, SOFA.y + 18, (SOFA.w - 28) / 2, 32, 9);
  ctx.fill();
  ctx.fillStyle = '#ffe6a7';
  rr(ctx, SOFA.x + 18, SOFA.y + 10, 24, 18, 6);
  ctx.fill();
  ctx.fillStyle = '#ffd0e0';
  rr(ctx, SOFA.x + SOFA.w - 44, SOFA.y + 10, 24, 18, 6);
  ctx.fill();

  // 커피 테이블 (우상단)
  ctx.fillStyle = '#f0f3f7';
  rr(ctx, CTABLE.x, CTABLE.y, CTABLE.w, CTABLE.h, 10);
  ctx.fill();
  ctx.strokeStyle = '#d7dfe8';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(CTABLE.x + 24, CTABLE.y + 18, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#d7dfe8';
  ctx.stroke();
  ctx.fillStyle = '#b58a5e';
  ctx.beginPath();
  ctx.arc(CTABLE.x + 58, CTABLE.y + 26, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#8ed3ae';
  ctx.beginPath();
  ctx.arc(CTABLE.x + 55, CTABLE.y + 23, 6, 0, Math.PI * 2);
  ctx.fill();

  plant(ctx, 368, 388, 1.15);
  plant(ctx, 632, 388, 1.15);

  // 창문
  ctx.fillStyle = '#cfe9ff';
  rr(ctx, 424, 372, 152, 12, 4);
  ctx.fill();
}

function drawMemberDesks(ctx) {
  for (const d of MEMBER_DESKS) {
    ctx.save();
    ctx.shadowColor = 'rgba(90,70,40,.14)';
    ctx.shadowBlur = 7;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = '#f2e7d6';
    rr(ctx, d.x, d.y, DESK_W, DESK_H, 8);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#e4d3bb';
    rr(ctx, d.x, d.y, DESK_W, 10, 6);
    ctx.fill();

    monitor(ctx, d.x + 10, d.y + 14, 28, 18);
    ctx.fillStyle = '#9fe3c6';
    ctx.fillRect(d.x + 13, d.y + 18, 8, 2);
    ctx.fillRect(d.x + 13, d.y + 22, 14, 2);

    ctx.fillStyle = '#fff';
    rr(ctx, d.x + 44, d.y + 16, 16, 12, 2);
    ctx.fill();
    ctx.fillStyle = '#ffc9d9';
    ctx.beginPath();
    ctx.arc(d.x + 72, d.y + 21, 4, 0, Math.PI * 2);
    ctx.fill();

    // 이름표
    ctx.fillStyle = roleColor(d.role);
    rr(ctx, d.x + 42, d.y + 30, 62, 10, 5);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = '600 7.5px Pretendard, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(d.role, d.x + 73, d.y + 35.5);

    chair(ctx, d.x < 500 ? d.x + DESK_W + 16 : d.x - 16, d.y + DESK_H / 2, 14, '#a9b0c4');
  }
}

/* 역할 색 */
const ROLE_COLORS = {
  피클: '#2ecc71',
  성룡: '#4b8bf5',
  제미나이: '#00b894',
  부이: '#ef7d57',
  오이: '#17c3b2',
  큐: '#e84393',
  키링: '#e1a600',
  챗GPT: '#64748b',
};
export function roleColor(role) {
  if (ROLE_COLORS[role]) return ROLE_COLORS[role];
  let h = 0;
  for (const ch of String(role || '')) h = (h * 31 + ch.codePointAt(0)) % 360;
  return `hsl(${h} 62% 52%)`;
}

function renderStatic(ctx) {
  drawFloorAndWalls(ctx);
  drawZones(ctx);
  drawMeeting(ctx);
  drawTasks(ctx);
  drawLinks(ctx);
  drawLounge(ctx);
  drawMemberDesks(ctx);
}

/* ───────────── 오피스 컨트롤러 ───────────── */

export function createOffice({ canvas, onMove, onZoneEnter, onZoneClick }) {
  const ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
  const staticLayer = document.createElement('canvas');

  const self = { x: 566, y: 598, tx: 566, ty: 598, moving: false };
  const selfMeta = { name: '나', role: '피클', bubble: '' };
  const remotes = new Map();
  let activeZone = null;
  let currentZone = null;
  let raf = null;
  let lastT = 0;
  let size = { w: 0, h: 0, dpr: 1, scale: 1, ox: 0, oy: 0 };
  let lastMoveCb = 0;
  const keys = new Set();

  function layout() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    if (w === size.w && h === size.h && dpr === size.dpr) return;
    size = { w, h, dpr, scale: 1, ox: 0, oy: 0 };
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    size.scale = Math.min(w / WORLD.w, h / WORLD.h);
    size.ox = (w - WORLD.w * size.scale) / 2;
    size.oy = (h - WORLD.h * size.scale) / 2;

    staticLayer.width = canvas.width;
    staticLayer.height = canvas.height;
    const sctx = staticLayer.getContext ? staticLayer.getContext('2d') : null;
    if (sctx) {
      sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      sctx.clearRect(0, 0, w, h);
      sctx.save();
      sctx.translate(size.ox, size.oy);
      sctx.scale(size.scale, size.scale);
      renderStatic(sctx);
      sctx.restore();
    }
  }

  function toWorld(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left - size.ox) / (size.scale || 1),
      y: (clientY - rect.top - size.oy) / (size.scale || 1),
    };
  }

  function setTarget(x, y) {
    self.tx = clamp(x, FLOOR.x + AVATAR_R, FLOOR.x + FLOOR.w - AVATAR_R);
    self.ty = clamp(y, FLOOR.y + AVATAR_R, FLOOR.y + FLOOR.h - AVATAR_R);
    self.moving = true;
  }

  function stepSelf(dt) {
    let kx = 0;
    let ky = 0;
    if (keys.size) {
      if (keys.has('a') || keys.has('arrowleft')) kx -= 1;
      if (keys.has('d') || keys.has('arrowright')) kx += 1;
      if (keys.has('w') || keys.has('arrowup')) ky -= 1;
      if (keys.has('s') || keys.has('arrowdown')) ky += 1;
    }
    if (kx || ky) {
      const len = Math.hypot(kx, ky) || 1;
      const step = SPEED * dt;
      const nx = self.x + (kx / len) * step;
      const ny = self.y + (ky / len) * step;
      let moved = false;
      if (!collides(nx, self.y)) { self.x = nx; moved = true; }
      if (!collides(self.x, ny)) { self.y = ny; moved = true; }
      if (moved) {
        self.tx = self.x;
        self.ty = self.y;
      }
      self.moving = moved;
      return moved;
    }

    if (!self.moving) return false;
    const dx = self.tx - self.x;
    const dy = self.ty - self.y;
    const dist = Math.hypot(dx, dy);
    const step = SPEED * dt;
    if (dist <= step || dist < 0.6) {
      if (!collides(self.tx, self.ty)) {
        self.x = self.tx;
        self.y = self.ty;
      }
      self.moving = false;
      return true;
    }

    const nx = self.x + (dx / dist) * step;
    const ny = self.y + (dy / dist) * step;
    let moved = false;
    if (!collides(nx, self.y)) { self.x = nx; moved = true; }
    if (!collides(self.x, ny)) { self.y = ny; moved = true; }

    if (!moved) {
      // 벽에 막히면 옆으로 미끄러진다
      const dir = Math.sign(dx) || (dx === 0 ? Math.sign(dy) * 0 + 1 : 1);
      const slide = (sign) => {
        const sx = self.x + sign * step;
        if (!collides(sx, self.y)) { self.x = sx; return true; }
        return false;
      };
      if (!slide(dir)) if (!slide(-dir)) self.moving = false;
      moved = true;
    }
    return moved;
  }

  function lerpRemotes(dt) {
    const k = Math.min(1, dt * 9);
    for (const p of remotes.values()) {
      p.x += (p.tx - p.x) * k;
      p.y += (p.ty - p.y) * k;
    }
  }

  function emitMove(force = false) {
    const t = performance.now();
    if (!force && t - lastMoveCb < 180) return;
    lastMoveCb = t;
    onMove?.(Math.round(self.x), Math.round(self.y));
  }

  function checkZone() {
    const z = zoneAtPoint(self.x, self.y);
    const id = z ? z.id : null;
    if (id === currentZone) return;
    currentZone = id;
    if (id && ZONE_TAB[id]) onZoneEnter?.(id, z);
  }

  function frame(t) {
    raf = requestAnimationFrame(frame);
    if (document.hidden) return;
    const dt = Math.min(0.05, Math.max(0, (t - (lastT || t)) / 1000));
    lastT = t;

    layout();
    const moved = stepSelf(dt);
    lerpRemotes(dt);
    checkZone();
    if (moved) emitMove();
    draw(t);
  }

  function draw(t) {
    if (!ctx) return;
    const { w, h, dpr, scale, ox, oy } = size;
    const bubbleRects = [];
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#ded6c9';
    ctx.fillRect(0, 0, w, h);
    if (staticLayer.width) ctx.drawImage(staticLayer, 0, 0, w, h);

    const px = (x) => x * scale + ox;
    const py = (y) => y * scale + oy;

    for (const z of ZONES) {
      if (activeZone === z.id) {
        const pulse = 0.5 + 0.5 * Math.sin(t / 380);
        ctx.save();
        ctx.strokeStyle = z.edge;
        ctx.globalAlpha = 0.5 + pulse * 0.4;
        ctx.lineWidth = 3;
        ctx.setLineDash([9, 7]);
        ctx.lineDashOffset = -t / 60;
        rr(ctx, px(z.x) + 2, py(z.y) + 2, z.w * scale - 4, z.h * scale - 4, 16);
        ctx.stroke();
        ctx.restore();
      }
      if (z.label) {
        const lx = px(z.x) + 8;
        const ly = py(z.y) + 8;
        const fs = Math.max(10, Math.min(12.5, w / 62));
        ctx.font = `700 ${fs}px Pretendard, "Apple SD Gothic Neo", sans-serif`;
        const tw = ctx.measureText(z.label).width;
        const hh = fs + 12;
        ctx.save();
        ctx.fillStyle = 'rgba(255,255,255,.93)';
        rr(ctx, lx, ly, tw + 16, hh, hh / 2);
        ctx.fill();
        ctx.strokeStyle = z.edge;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = '#3b3552';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(z.label, lx + 8, ly + hh / 2 + 0.5);
        ctx.restore();
      }
    }

    for (const p of remotes.values()) drawAvatar(ctx, px(p.x), py(p.y), p, false, w, t, bubbleRects);
    drawAvatar(ctx, px(self.x), py(self.y), { ...selfMeta }, true, w, t, bubbleRects);
  }

  function drawAvatar(c, x, y, p, isSelf, w, t, bubbleRects = []) {
    const r = Math.max(10, Math.min(15, w / 46));
    const color = roleColor(p.role || p.badge);
    const bob = isSelf && !self.moving ? Math.sin(t / 520) * 1.2 : 0;

    c.fillStyle = 'rgba(60,45,90,.18)';
    c.beginPath();
    c.ellipse(x, y + r * 0.95, r * 0.85, r * 0.38, 0, 0, Math.PI * 2);
    c.fill();

    if (isSelf) {
      const pulse = 0.5 + 0.5 * Math.sin(t / 420);
      c.strokeStyle = `rgba(108,92,231,${0.3 + pulse * 0.35})`;
      c.lineWidth = 2.5;
      c.beginPath();
      c.arc(x, y + bob, r + 5 + pulse * 2, 0, Math.PI * 2);
      c.stroke();
    }

    c.fillStyle = color;
    c.beginPath();
    c.arc(x, y + bob, r, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = 'rgba(255,255,255,.92)';
    c.lineWidth = 2;
    c.stroke();

    c.fillStyle = '#fff';
    c.font = `800 ${Math.round(r * 0.95)}px Pretendard, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(String(p.name || '?').trim()[0] || '?', x, y + bob + 0.5);

    const fs = Math.max(9.5, Math.min(11.5, w / 70));
    c.font = `700 ${fs}px Pretendard, "Apple SD Gothic Neo", sans-serif`;
    const label = isSelf ? `${p.name} (나)` : p.name;
    const tw = c.measureText(label).width;
    const pillW = tw + 14;
    const pillH = fs + 8;
    const py0 = y + bob + r + 5;
    c.fillStyle = isSelf ? 'rgba(108,92,231,.92)' : 'rgba(38,32,64,.82)';
    rr(c, x - pillW / 2, py0, pillW, pillH, pillH / 2);
    c.fill();
    c.fillStyle = '#fff';
    c.fillText(label, x, py0 + pillH / 2 + 0.5);

    const bubble = String(p.bubble || '').trim();
    if (bubble) {
      const text = bubble.length > 22 ? `${bubble.slice(0, 21)}…` : bubble;
      const bfs = Math.max(9.5, Math.min(11, w / 74));
      c.font = `600 ${bfs}px Pretendard, "Apple SD Gothic Neo", sans-serif`;
      const bw = Math.min(c.measureText(text).width + 18, Math.max(120, w * 0.42));
      const bh = bfs + 14;
      const bx = clamp(x - bw / 2, 4, Math.max(4, w - bw - 4));
      const by = y + bob - r - bh - 8;
      // 이미 그린 말풍선과 겹치면 생략 (사람이 몰릴 때 정신없지 않게)
      const overlaps = bubbleRects.some(
        (q) => bx < q.x + q.w + 4 && bx + bw + 4 > q.x && by < q.y + q.h + 4 && by + bh + 4 > q.y,
      );
      if (overlaps) return;
      bubbleRects.push({ x: bx, y: by, w: bw, h: bh });
      c.save();
      c.shadowColor = 'rgba(40,28,70,.18)';
      c.shadowBlur = 8;
      c.shadowOffsetY = 2;
      c.fillStyle = '#fff';
      rr(c, bx, by, bw, bh, 9);
      c.fill();
      c.restore();
      c.strokeStyle = isSelf ? '#cfc6f7' : '#e3dff2';
      c.lineWidth = 1.4;
      rr(c, bx, by, bw, bh, 9);
      c.stroke();
      c.fillStyle = '#fff';
      c.beginPath();
      c.moveTo(clamp(x - 5, bx + 10, bx + bw - 10), by + bh - 1);
      c.lineTo(clamp(x, bx + 10, bx + bw - 10), by + bh + 6);
      c.lineTo(clamp(x + 5, bx + 10, bx + bw - 10), by + bh - 1);
      c.closePath();
      c.fill();
      c.fillStyle = '#3a3452';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(text, bx + bw / 2, by + bh / 2 + 0.5, bw - 12);
    }
  }

  /* ── 입력 ── */

  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const { x, y } = toWorld(e.clientX, e.clientY);
    const z = zoneAtPoint(x, y);
    setTarget(x, y);
    emitMove(true);
    if (z && ZONE_TAB[z.id]) onZoneClick?.(z.id, z);
    canvas.setPointerCapture?.(e.pointerId);
  });

  const KEYMAP = new Set(['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright']);
  function onKeyDown(e) {
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return;
    const k = e.key.toLowerCase();
    if (!KEYMAP.has(k)) return;
    if (k.startsWith('arrow')) e.preventDefault();
    keys.add(k);
    self.moving = true;
  }
  function onKeyUp(e) {
    const k = e.key.toLowerCase();
    if (KEYMAP.has(k)) keys.delete(k);
  }
  function onBlur() {
    keys.clear();
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  layout();
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => layout()).observe(canvas);
  } else {
    window.addEventListener('resize', () => layout());
  }
  raf = requestAnimationFrame(frame);

  return {
    setSelf({ name, role }) {
      selfMeta.name = name || '나';
      selfMeta.role = role || selfMeta.role;
    },
    setBubble(text) {
      selfMeta.bubble = text || '';
    },
    setActiveZone(id) {
      activeZone = id;
    },
    setPlayers(list) {
      const seen = new Set();
      for (const p of list || []) {
        if (!p || p.id == null) continue;
        seen.add(p.id);
        const prev = remotes.get(p.id);
        const desk = DESK_SEATS.find((s) => s.name === p.name) || DESK_SEATS[0];
        let h = 0;
        for (const ch of String(p.id)) h = (h * 31 + ch.codePointAt(0)) % 997;
        const scatX = desk.x + ((h % 3) - 1) * 16;
        const scatY = desk.y + ((Math.floor(h / 3) % 2) * 12 - 6);
        const tx = Number.isFinite(p.x) ? p.x : scatX;
        const ty = Number.isFinite(p.y) ? p.y : scatY;
        if (!prev) {
          remotes.set(p.id, {
            id: p.id,
            name: p.name || '?',
            role: p.role || p.badge || '?',
            bubble: p.bubble || '',
            x: tx,
            y: ty,
            tx,
            ty,
          });
        } else {
          prev.name = p.name || prev.name;
          prev.role = p.role || p.badge || prev.role;
          prev.bubble = p.bubble || '';
          prev.tx = tx;
          prev.ty = ty;
        }
      }
      for (const id of [...remotes.keys()]) if (!seen.has(id)) remotes.delete(id);
    },
    getSelf() {
      return { x: self.x, y: self.y };
    },
    teleport(x, y) {
      self.x = x;
      self.y = y;
      self.tx = x;
      self.ty = y;
      self.moving = false;
    },
    focusZone(id) {
      const z = ZONES.find((zz) => zz.id === id);
      if (!z) return;
      setTarget(z.x + z.w / 2, z.y + z.h - 34);
    },
    refresh() {
      size = { w: -1, h: -1, dpr: size.dpr, scale: 1, ox: 0, oy: 0 };
      layout();
    },
    destroy() {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    },
    __internals: { collides, zoneAtPoint, FLOOR, AVATAR_R, OBSTACLES },
  };
}
