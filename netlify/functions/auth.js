'use strict';
/* Sign-in: a plain email and password that works with nothing but this site,
   plus Google and Apple, which turn on the moment their credentials exist.
   Nothing here can ever lock him out of his own entries: the app's data stays
   on the device and this only says who he is. */

const crypto = require('crypto');
const { json, cookie, baseUrl } = require('../lib/util');
const store = require('../lib/store');
const session = require('../lib/session');

const USERS = 'users';
const RATE = 'auth-rate';
const MIN_PASSWORD = 10;
const MAX_TRIES = 12;
const WINDOW_MS = 15 * 60 * 1000;

function scryptHash(password, salt) {
  return crypto.scryptSync(String(password), Buffer.from(salt, 'hex'), 64, { N: 16384, r: 8, p: 1 }).toString('hex');
}

function same(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function userKey(email) { return crypto.createHash('sha256').update(String(email).toLowerCase().trim()).digest('hex'); }

function validEmail(email) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || '').trim()) && String(email).length <= 160; }

function clientIp(event) {
  const h = event.headers || {};
  return String(h['x-nf-client-connection-ip'] || h['x-forwarded-for'] || 'local').split(',')[0].trim();
}

async function tooMany(event, action) {
  const key = clientIp(event) + '-' + action;
  const rec = await store.get(RATE, key).catch(() => null);
  if (!rec) return false;
  if (Date.now() - rec.at > WINDOW_MS) return false;
  return rec.n >= MAX_TRIES;
}

async function noteTry(event, action) {
  const key = clientIp(event) + '-' + action;
  const rec = await store.get(RATE, key).catch(() => null);
  const fresh = !rec || (Date.now() - rec.at > WINDOW_MS);
  await store.set(RATE, key, { at: fresh ? Date.now() : rec.at, n: fresh ? 1 : rec.n + 1 }).catch(() => {});
}

async function clearTries(event, action) {
  await store.del(RATE, clientIp(event) + '-' + action).catch(() => {});
}

function body(event) {
  const raw = event.body || '';
  const text = event.isBase64Encoded ? Buffer.from(raw, 'base64').toString('utf8') : raw;
  if (/^application\/json/.test((event.headers || {})['content-type'] || '')) {
    try { return JSON.parse(text || '{}'); } catch (e) { return {}; }
  }
  try { return JSON.parse(text || '{}'); } catch (e) {
    const out = {};
    new URLSearchParams(text).forEach((v, k) => { out[k] = v; });
    return out;
  }
}

async function findUser(email) { return store.get(USERS, userKey(email)).catch(() => null); }

async function upsertFederated(email, provider, subject) {
  const existing = await findUser(email);
  if (existing) {
    const providers = new Set(existing.providers || ['password']);
    providers.add(provider);
    const next = Object.assign({}, existing, { providers: [...providers], lastSeen: Date.now() });
    await store.set(USERS, userKey(email), next);
    return next;
  }
  const user = {
    id: crypto.randomBytes(9).toString('hex'),
    email: String(email).toLowerCase().trim(),
    providers: [provider],
    subject: subject || null,
    createdAt: Date.now(),
    lastSeen: Date.now()
  };
  await store.set(USERS, userKey(email), user);
  return user;
}

function providers() {
  return {
    password: true,
    google: !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    apple: !!(process.env.APPLE_CLIENT_ID && process.env.APPLE_TEAM_ID && process.env.APPLE_KEY_ID && process.env.APPLE_PRIVATE_KEY)
  };
}

/* ---------- google / apple ---------- */
function redirect(url, extra) { return { statusCode: 302, headers: Object.assign({ location: url, 'cache-control': 'no-store' }, extra || {}), body: '' }; }

function stateFor(provider) {
  const raw = JSON.stringify({ p: provider, t: Date.now(), n: crypto.randomBytes(8).toString('hex') });
  const mac = crypto.createHmac('sha256', process.env.SESSION_SECRET || 'local-dev-secret').update(raw).digest('base64url');
  return Buffer.from(raw).toString('base64url') + '.' + mac;
}

function checkState(state, provider) {
  const s = String(state || '');
  const dot = s.lastIndexOf('.');
  if (dot < 0) return false;
  const raw = Buffer.from(s.slice(0, dot), 'base64url').toString('utf8');
  const mac = crypto.createHmac('sha256', process.env.SESSION_SECRET || 'local-dev-secret').update(raw).digest('base64url');
  if (mac !== s.slice(dot + 1)) return false;
  try {
    const o = JSON.parse(raw);
    return o.p === provider && (Date.now() - o.t) < 10 * 60 * 1000;
  } catch (e) { return false; }
}

function appleClientSecret() {
  const team = process.env.APPLE_TEAM_ID, kid = process.env.APPLE_KEY_ID, key = (process.env.APPLE_PRIVATE_KEY || '').replace(/\\n/g, '\n');
  const client = process.env.APPLE_CLIENT_ID;
  if (!team || !kid || !key || !client) return null;
  const now = Math.floor(Date.now() / 1000);
  const head = Buffer.from(JSON.stringify({ alg: 'ES256', kid })).toString('base64url');
  const claim = Buffer.from(JSON.stringify({ iss: team, iat: now, exp: now + 3600, aud: 'https://appleid.apple.com', sub: client })).toString('base64url');
  const signer = crypto.createSign('SHA256');
  signer.update(head + '.' + claim);
  return head + '.' + claim + '.' + signer.sign(key).toString('base64url');
}

function jwtPayload(idToken) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) return null;
  try { return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')); } catch (e) { return null; }
}

async function startProvider(provider, event) {
  const cfg = providers();
  const cb = baseUrl(event) + '/.netlify/functions/auth?action=callback&provider=' + provider;
  if (provider === 'google') {
    if (!cfg.google) return json(400, { ok: false, code: 'provider_not_configured', provider: 'google' });
    const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    u.searchParams.set('client_id', process.env.GOOGLE_CLIENT_ID);
    u.searchParams.set('redirect_uri', cb);
    u.searchParams.set('response_type', 'code');
    u.searchParams.set('scope', 'openid email profile');
    u.searchParams.set('state', stateFor('google'));
    u.searchParams.set('prompt', 'select_account');
    return redirect(u.toString());
  }
  if (provider === 'apple') {
    if (!cfg.apple) return json(400, { ok: false, code: 'provider_not_configured', provider: 'apple' });
    const u = new URL('https://appleid.apple.com/auth/authorize');
    u.searchParams.set('client_id', process.env.APPLE_CLIENT_ID);
    u.searchParams.set('redirect_uri', cb);
    u.searchParams.set('response_type', 'code');
    u.searchParams.set('scope', 'name email');
    u.searchParams.set('response_mode', 'form_post');
    u.searchParams.set('state', stateFor('apple'));
    return redirect(u.toString());
  }
  return json(400, { ok: false, code: 'bad_provider' });
}

async function finishProvider(provider, event) {
  const cfg = providers();
  if (!cfg[provider]) return json(400, { ok: false, code: 'provider_not_configured', provider });
  const q = event.queryStringParameters || {};
  const b = body(event);
  if (!checkState(q.state || b.state, provider)) return json(400, { ok: false, code: 'bad_state' });
  const code = q.code || b.code;
  if (!code) return json(400, { ok: false, code: 'no_code' });
  const cb = baseUrl(event) + '/.netlify/functions/auth?action=callback&provider=' + provider;

  let email = null;
  try {
    if (provider === 'google') {
      const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code, client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET,
          redirect_uri: cb, grant_type: 'authorization_code'
        }).toString()
      });
      const j = await res.json();
      const claims = jwtPayload(j.id_token);
      email = claims && claims.email && claims.email_verified ? claims.email : null;
    } else {
      const secret = appleClientSecret();
      const res = await fetch('https://appleid.apple.com/auth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code, client_id: process.env.APPLE_CLIENT_ID, client_secret: secret,
          redirect_uri: cb, grant_type: 'authorization_code'
        }).toString()
      });
      const j = await res.json();
      const claims = jwtPayload(j.id_token);
      email = claims && claims.email ? claims.email : null;
    }
  } catch (e) { email = null; }
  if (!email) return redirect('/?auth=provider_failed');

  const user = await upsertFederated(email, provider);
  const s = await session.create(user);
  return redirect('/?auth=ok', { 'set-cookie': cookie(session.COOKIE, s.value, { maxAge: s.maxAge, secure: /^https/.test(baseUrl(event)) }) });
}

exports.handler = async (event) => {
  const q = event.queryStringParameters || {};
  const action = String(q.action || 'me');
  const method = (event.httpMethod || 'GET').toUpperCase();

  if (action === 'providers') return json(200, Object.assign({ ok: true }, providers()));

  if (action === 'start') return startProvider(String(q.provider || ''), event);
  if (action === 'callback') return finishProvider(String(q.provider || ''), event);

  if (action === 'me') {
    const s = await session.readSession(event);
    if (!s) return json(200, { ok: false, code: 'no_session', providers: providers() });
    return json(200, { ok: true, user: { email: s.email }, providers: providers() });
  }

  if (action === 'signout') {
    await session.destroy(event);
    return json(200, { ok: true }, {
      'set-cookie': cookie(session.COOKIE, '', { maxAge: 0, secure: /^https/.test(baseUrl(event)) })
    });
  }

  if (method !== 'POST') return json(405, { ok: false, code: 'method' });

  if (action === 'signup' || action === 'signin') {
    const b = body(event);
    const email = String(b.email || '').trim().toLowerCase();
    const password = String(b.password || '');
    if (await tooMany(event, action)) return json(429, { ok: false, code: 'too_many' });
    if (!validEmail(email)) return json(400, { ok: false, code: 'bad_email' });

    if (action === 'signup') {
      if (password.length < MIN_PASSWORD) return json(400, { ok: false, code: 'weak_password', min: MIN_PASSWORD });
      if (await findUser(email)) return json(409, { ok: false, code: 'exists' });
      const salt = crypto.randomBytes(16).toString('hex');
      const user = {
        id: crypto.randomBytes(9).toString('hex'),
        email,
        salt,
        hash: scryptHash(password, salt),
        providers: ['password'],
        createdAt: Date.now(),
        lastSeen: Date.now()
      };
      await store.set(USERS, userKey(email), user);
      const s = await session.create(user);
      await clearTries(event, action);
      return json(200, { ok: true, user: { email } }, {
        'set-cookie': cookie(session.COOKIE, s.value, { maxAge: s.maxAge, secure: /^https/.test(baseUrl(event)) })
      });
    }

    const user = await findUser(email);
    const ok = user && user.hash && same(scryptHash(password, user.salt), user.hash);
    if (!ok) {
      await noteTry(event, action);
      return json(401, { ok: false, code: 'bad_credentials' });
    }
    await clearTries(event, action);
    const next = Object.assign({}, user, { lastSeen: Date.now() });
    await store.set(USERS, userKey(email), next);
    const s = await session.create(next);
    return json(200, { ok: true, user: { email } }, {
      'set-cookie': cookie(session.COOKIE, s.value, { maxAge: s.maxAge, secure: /^https/.test(baseUrl(event)) })
    });
  }

  return json(400, { ok: false, code: 'bad_action' });
};

exports._test = { scryptHash, validEmail, providers };
