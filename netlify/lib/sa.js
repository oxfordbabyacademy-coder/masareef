'use strict';
/* Google service account: sign a JWT, trade it for an access token, read a
   Drive file's bytes. No dependency, only node's crypto. */

const crypto = require('crypto');

const TOKEN_URL = process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const DRIVE_BASE = process.env.DRIVE_API_BASE || 'https://www.googleapis.com';
const SCOPE = 'https://www.googleapis.com/auth/drive.readonly';

function b64url(input) {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/* the credentials come from the environment as one JSON blob (base64 or raw json) */
function credentials() {
  const raw = process.env.GOOGLE_SA_JSON || '';
  if (!raw) return null;
  try {
    const txt = raw.trim().charAt(0) === '{' ? raw : Buffer.from(raw, 'base64').toString('utf8');
    const c = JSON.parse(txt);
    if (!c.client_email || !c.private_key) return null;
    return { client_email: c.client_email, private_key: String(c.private_key).replace(/\\n/g, '\n') };
  } catch (e) { return null; }
}

function signedAssertion(creds) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({
    iss: creds.client_email,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: now,
    exp: now + 3600
  }));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(header + '.' + claims);
  const sig = signer.sign(creds.private_key).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return header + '.' + claims + '.' + sig;
}

async function accessToken(creds) {
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion: signedAssertion(creds)
  });
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'cache-control': 'no-cache' },
    body: body.toString()
  });
  const j = await res.json().catch(() => null);
  if (!res.ok || !j || !j.access_token) {
    const why = j && (j.error_description || j.error) ? String(j.error_description || j.error) : 'http ' + res.status;
    throw new Error('token: ' + why);
  }
  return j.access_token;
}

async function downloadFile(fileId, token) {
  const url = DRIVE_BASE + '/drive/v3/files/' + encodeURIComponent(fileId) +
    '?alt=media&supportsAllDrives=true';
  const headers = { 'cache-control': 'no-cache' };
  if (token) headers.authorization = 'Bearer ' + token;
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error('drive: http ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 20 * 1024 * 1024) throw new Error('drive: file too large');
  return buf;
}

/* link-shared file, used only when no service account is configured */
async function downloadPublic(fileId) {
  const url = 'https://drive.usercontent.google.com/download?id=' + encodeURIComponent(fileId) +
    '&export=download&confirm=t';
  const res = await fetch(url, { headers: { 'cache-control': 'no-cache' } });
  if (!res.ok) throw new Error('drive: http ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 20 * 1024 * 1024) throw new Error('drive: file too large');
  return buf;
}

function fileIdFromUrl(url) {
  const u = String(url || '').trim();
  if (!u) return null;
  let m = u.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  m = u.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  if (/^[A-Za-z0-9_-]{20,}$/.test(u)) return u;
  return null;
}

module.exports = { credentials, accessToken, downloadFile, downloadPublic, fileIdFromUrl, signedAssertion };
