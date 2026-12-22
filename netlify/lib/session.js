'use strict';
/* Session records: a random id, an HMAC over it, and a 30 day life.
   The cookie is httpOnly, so the page itself cannot read it. */

const crypto = require('crypto');
const store = require('./store');
const { parseCookies } = require('./util');

const COOKIE = 'tg_session';
const DAYS = 30;
const STORE = 'sessions';

function secret() {
  const s = process.env.SESSION_SECRET || '';
  if (s) return s;
  // local runs get a stable secret so a restart does not sign everyone out
  return 'local-dev-secret-' + (process.env.LOCAL_STORE_DIR || 'dev');
}

function sign(sid) {
  return crypto.createHmac('sha256', secret()).update(sid).digest('base64url');
}

function verify(sid, mac) {
  const want = sign(sid);
  const a = Buffer.from(String(mac || ''));
  const b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function create(user) {
  const sid = crypto.randomBytes(24).toString('base64url');
  const exp = Date.now() + DAYS * 24 * 3600 * 1000;
  await store.set(STORE, sid, { userId: user.id, email: user.email, createdAt: Date.now(), exp });
  return { value: sid + '.' + sign(sid), maxAge: DAYS * 24 * 3600 };
}

async function readSession(event) {
  const jar = parseCookies((event.headers || {}).cookie || (event.headers || {}).Cookie);
  const raw = jar[COOKIE];
  if (!raw) return null;
  const dot = raw.lastIndexOf('.');
  if (dot < 0) return null;
  const sid = raw.slice(0, dot);
  const mac = raw.slice(dot + 1);
  if (!verify(sid, mac)) return null;
  const rec = await store.get(STORE, sid).catch(() => null);
  if (!rec) return null;
  if (!(rec.exp > Date.now())) {
    await store.del(STORE, sid).catch(() => {});
    return null;
  }
  return rec;
}

async function destroy(event) {
  const jar = parseCookies((event.headers || {}).cookie || (event.headers || {}).Cookie);
  const raw = jar[COOKIE];
  if (!raw) return;
  const dot = raw.lastIndexOf('.');
  if (dot > 0) await store.del(STORE, raw.slice(0, dot)).catch(() => {});
}

module.exports = { COOKIE, create, readSession, destroy, verify, sign };
