export const CODEX_SECRET_PATTERN = /^[0-9a-f]{64}$/i;

export async function signCodexCall(roomId, message, secret) {
  const keyBytes = Uint8Array.from(secret.match(/../g), (byte) => Number.parseInt(byte, 16));
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const record = { v: 1, id: crypto.randomUUID(), ts: message.ts, sender: message.name, text: message.text };
  const payload = JSON.stringify([record.v, roomId, record.id, record.ts, record.sender, record.text]);
  const digest = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  const mac = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return { ...record, mac };
}
