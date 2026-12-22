'use strict';
/* small shared helpers for the functions */

function json(statusCode, body, extraHeaders) {
  return {
    statusCode,
    headers: Object.assign({
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store, max-age=0',
      'x-content-type-options': 'nosniff'
    }, extraHeaders || {}),
    body: JSON.stringify(body)
  };
}

function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach(part => {
    const i = part.indexOf('=');
    if (i < 0) return;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  });
  return out;
}

function cookie(name, value, opts) {
  const o = opts || {};
  const bits = [name + '=' + encodeURIComponent(value), 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (o.maxAge != null) bits.push('Max-Age=' + o.maxAge);
  if (o.secure) bits.push('Secure');
  return bits.join('; ');
}

function baseUrl(event) {
  const h = event.headers || {};
  const host = h['x-forwarded-host'] || h.host || 'localhost';
  const proto = h['x-forwarded-proto'] || 'https';
  return proto + '://' + host;
}

module.exports = { json, parseCookies, cookie, baseUrl };
