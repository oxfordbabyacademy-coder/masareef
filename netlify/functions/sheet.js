'use strict';
/* The entrusted number, read straight out of an .xlsx on Google Drive.
   Two ways in, the private one first:
   1. a Google service account the app owns (GOOGLE_SA_JSON). He shares the
      file with that account and nobody else can read it.
   2. a link-shared file, used only when no service account is configured.
   With no file passed, the function uses the site's own configured file, so a
   signed-in user gets the number with no setup at all. */

const { json, parseCookies } = require('../lib/util');
const sa = require('../lib/sa');
const { readCell, parseCell } = require('../lib/xlsx');
const auth = require('../lib/session');

const DEFAULT_FILE = process.env.ENTRUSTED_FILE_ID || '';
const DEFAULT_CELL = process.env.ENTRUSTED_CELL || '';

exports.handler = async (event) => {
  const q = (event && event.queryStringParameters) || {};
  const method = (event && event.httpMethod) || 'GET';

  if (method === 'OPTIONS') return json(204, {});

  /* what the app needs to tell him about the one step that is his */
  if (q.action === 'config') {
    const creds = sa.credentials();
    return json(200, {
      ok: true,
      configured: !!(creds && DEFAULT_FILE),
      has_service_account: !!creds,
      service_account_email: creds ? creds.client_email : null,
      default_file: DEFAULT_FILE ? true : false,
      default_cell: DEFAULT_CELL || null
    });
  }

  const session = await auth.readSession(event).catch(() => null);
  if (!session) return json(401, { ok: false, code: 'no_session' });

  const cellRaw = q.cell || DEFAULT_CELL;
  const cell = parseCell(cellRaw);
  if (!cell) return json(400, { ok: false, code: 'badcell' });

  const explicit = q.file || sa.fileIdFromUrl(q.url || '');
  const fileId = explicit || DEFAULT_FILE;
  if (!fileId) return json(400, { ok: false, code: 'nofile' });

  const creds = sa.credentials();
  let buf;
  let via = 'service_account';
  try {
    if (creds) {
      const token = await sa.accessToken(creds);
      buf = await sa.downloadFile(fileId, token);
    } else {
      via = 'link';
      buf = await sa.downloadPublic(fileId);
    }
  } catch (err) {
    const msg = String(err && err.message || '');
    const code = /^token:/.test(msg) ? 'sa_token' : /^drive: http 404/.test(msg) ? 'notfound'
      : /^drive: http 40[13]/.test(msg) ? 'nopermission' : 'download';
    return json(200, {
      ok: false, code, via,
      service_account_email: creds ? creds.client_email : null,
      message: msg.slice(0, 200)
    });
  }

  let cellResult;
  try { cellResult = readCell(buf, cellRaw); }
  catch (e) { return json(200, { ok: false, code: 'notxlsx', via }); }

  if (!cellResult.ok) {
    return json(200, {
      ok: false, code: cellResult.code, via,
      service_account_email: creds ? creds.client_email : null
    });
  }
  return json(200, {
    ok: true,
    value: cellResult.value,
    cell: String(cellRaw).toUpperCase(),
    via,
    service_account_email: creds ? creds.client_email : null,
    read_at: new Date().toISOString()
  });
};
