const { createHash } = require('node:crypto');
const { initializeApp } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const { defineSecret } = require('firebase-functions/params');
const { onRequest } = require('firebase-functions/v2/https');

const REGION = 'asia-southeast1';
const ALLOWED_ORIGIN = 'https://tjdfyd6069-png.github.io';
const MODEL = 'gemini-3.5-flash-lite';
const DAILY_LIMIT = 20;
const CLIENT_DAILY_LIMIT = 5;
const GEMINI_API_KEY = defineSecret('GEMINI_API_KEY');

initializeApp({
  databaseURL: 'https://realtime-database-a84d0-default-rtdb.firebaseio.com',
});

async function consumeDailyQuota(clientId) {
  const day = new Date().toISOString().slice(0, 10);
  const ref = getDatabase().ref('_serverPrivate/geminiUsage');
  const result = await ref.transaction((current) => {
    const usage = current && current.day === day
      ? current
      : { day, total: 0, clients: {} };
    const clients = usage.clients || {};
    const clientCount = Number(clients[clientId] || 0);
    if (Number(usage.total || 0) >= DAILY_LIMIT || clientCount >= CLIENT_DAILY_LIMIT) {
      return;
    }
    return {
      day,
      total: Number(usage.total || 0) + 1,
      clients: { ...clients, [clientId]: clientCount + 1 },
    };
  });
  return result.committed;
}

exports.askGemini = onRequest(
  {
    region: REGION,
    secrets: [GEMINI_API_KEY],
    maxInstances: 1,
    concurrency: 1,
    timeoutSeconds: 45,
    memory: '256MiB',
  },
  async (req, res) => {
    const origin = req.get('origin');
    if (origin !== ALLOWED_ORIGIN) {
      res.status(403).json({ error: '허용되지 않은 사이트에서 요청했어요.' });
      return;
    }

    res.set('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
    res.set('Vary', 'Origin');
    res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.status(204).send('');
      return;
    }
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'POST 요청만 사용할 수 있어요.' });
      return;
    }

    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    if (!prompt || prompt.length > 1200) {
      res.status(400).json({ error: '질문은 1~1,200자까지 입력해 주세요.' });
      return;
    }
    if (!GEMINI_API_KEY.value()) {
      res.status(503).json({ error: '서버의 Gemini 키 설정을 확인해 주세요.' });
      return;
    }

    try {
      const clientId = createHash('sha256')
        .update(String(req.ip || 'unknown'))
        .digest('hex')
        .slice(0, 24);
      const allowed = await consumeDailyQuota(clientId);
      if (!allowed) {
        res.status(429).json({ error: '오늘 사용할 수 있는 제미나이 횟수를 다 썼어요.' });
        return;
      }

      const geminiResponse = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/models/' + MODEL + ':generateContent',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': GEMINI_API_KEY.value(),
          },
          body: JSON.stringify({
            system_instruction: {
              parts: [{ text: '너는 합동 비서실 회의실에 참여하는 제미나이 AI야. 한국어로 친절하고 간결하게 답해. 질문에 필요한 내용만 답하고, 모르는 내용은 모른다고 말해.' }],
            },
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { maxOutputTokens: 512, temperature: 0.7 },
          }),
          signal: AbortSignal.timeout(30_000),
        },
      );

      if (!geminiResponse.ok) {
        console.error('[gemini] upstream status:', geminiResponse.status);
        res.status(502).json({ error: 'Gemini 응답을 받지 못했어요. 잠시 후 다시 시도해 주세요.' });
        return;
      }

      const payload = await geminiResponse.json();
      const answer = (payload.candidates?.[0]?.content?.parts || [])
        .map((part) => part.text || '')
        .join('')
        .trim()
        .slice(0, 4000);

      if (!answer) {
        res.status(502).json({ error: '제미나이 답변이 비어 있어요. 질문을 바꿔 다시 시도해 주세요.' });
        return;
      }
      res.status(200).json({ answer });
    } catch (err) {
      console.error('[gemini] request failed:', err?.name || 'Error');
      res.status(500).json({ error: '제미나이 연결 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요.' });
    }
  },
);

