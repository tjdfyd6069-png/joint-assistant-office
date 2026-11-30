/* ══════════════════════════════════════════════════════════════
   Firebase Realtime Database 설정
   ══════════════════════════════════════════════════════════════
   Firebase 콘솔 → 프로젝트 설정 → 내 앱 → SDK 설정 및 구성 →
   "구성" 값을 아래에 그대로 붙여 넣으면 실시간 동기화가 켜집니다.

   databaseURL 은 꼭 필요합니다.
   (Realtime Database 를 만들면 https://<프로젝트>-default-rtdb.firebaseio.com 형태)

   아래 값이 그대로(REPLACE_WITH_FIREBASE_CONFIG) 남아 있으면
   앱은 자동으로 '로컬 미리보기 모드'(localStorage)로 동작하며,
   화면 상단에 안내 배너가 표시됩니다.
   ══════════════════════════════════════════════════════════════ */

export const firebaseConfig = {
  apiKey: 'AIzaSyC5KXdAXdcjtYSSGIJ64s0dbPQ6Vvs4izI',
  authDomain: 'realtime-database-a84d0.firebaseapp.com',
  databaseURL: 'https://realtime-database-a84d0-default-rtdb.firebaseio.com',
  projectId: 'realtime-database-a84d0',
  storageBucket: 'realtime-database-a84d0.firebasestorage.app',
  messagingSenderId: '914880963571',
  appId: '1:914880963571:web:809ba77519482d4a192886',
  measurementId: 'G-PYWGZ8MBHF',
};

/** 설정이 실제 값으로 채워졌는지 판단합니다. */
export function isFirebaseConfigured(config = firebaseConfig) {
  const values = Object.values(config).filter(Boolean);
  if (values.length === 0) return false;
  if (values.some(v => String(v).includes('REPLACE_WITH_FIREBASE_CONFIG'))) return false;
  return Boolean(config.apiKey) && Boolean(config.databaseURL);
}

/** Firebase SDK 버전 (CDN ESM) */
export const FIREBASE_SDK_VERSION = '10.12.2';
