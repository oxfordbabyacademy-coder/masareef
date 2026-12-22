'use strict';
/* Reads one cell out of an .xlsx file without any dependency.
   An .xlsx is a zip of xml parts, so: unzip in memory, then read the
   workbook, the sheet it points at, and the shared strings table. */

const zlib = require('zlib');

/* ---------- zip ---------- */
function readZip(buf) {
  // find the End Of Central Directory record, scanning back over the comment
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i >= buf.length - 22 - 65535; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = {};
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory');
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
    files[name] = { method, compSize, localOff };
    p += 46 + nameLen + extraLen + commentLen;
  }
  return {
    names: Object.keys(files),
    read(name) {
      const f = files[name];
      if (!f) return null;
      const lo = f.localOff;
      if (buf.readUInt32LE(lo) !== 0x04034b50) throw new Error('bad local header');
      const nameLen = buf.readUInt16LE(lo + 26);
      const extraLen = buf.readUInt16LE(lo + 28);
      const start = lo + 30 + nameLen + extraLen;
      const raw = buf.slice(start, start + f.compSize);
      if (f.method === 0) return raw.toString('utf8');
      if (f.method === 8) return zlib.inflateRawSync(raw).toString('utf8');
      throw new Error('unsupported compression ' + f.method);
    }
  };
}

/* ---------- tiny xml helpers ---------- */
function decodeXml(s) {
  return String(s)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function attrs(tag) {
  const out = {};
  const re = /([A-Za-z_:][-A-Za-z0-9_:.]*)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(tag))) out[m[1]] = decodeXml(m[2]);
  return out;
}

/* column letters -> zero based index: A=0, Z=25, AA=26 */
function colIndex(letters) {
  let n = 0;
  for (const ch of String(letters).toUpperCase()) {
    const v = ch.charCodeAt(0) - 64;
    if (v < 1 || v > 26) return -1;
    n = n * 26 + v;
  }
  return n - 1;
}

function splitRef(ref) {
  const m = String(ref || '').toUpperCase().match(/^\$?([A-Z]+)\$?(\d+)$/);
  if (!m) return null;
  const col = colIndex(m[1]);
  const row = parseInt(m[2], 10);
  if (col < 0 || !(row > 0)) return null;
  return { col, row: row - 1 };
}

/* "B2" -> {col:1,row:1}; also accepts "Sheet1!B2" and "$B$2" */
function parseCell(cell) {
  const raw = String(cell || '').trim().replace(/^.*!/, '');
  return splitRef(raw);
}

/* ---------- shared strings ---------- */
function sharedStrings(xml) {
  if (!xml) return [];
  const out = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = siRe.exec(xml))) {
    const inner = m[1];
    // concatenate every <t> in the item (rich text runs included), skip phonetic runs
    let text = '';
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let t;
    while ((t = tRe.exec(inner))) text += decodeXml(t[1]);
    out.push(text);
  }
  return out;
}

/* ---------- workbook -> first sheet part ---------- */
function firstSheetPath(zip) {
  const wb = zip.read('xl/workbook.xml');
  const rels = zip.read('xl/_rels/workbook.xml.rels');
  let rid = null;
  if (wb) {
    const m = wb.match(/<sheet\b[^>]*\/>/);
    if (m) rid = (attrs(m[0])['r:id'] || attrs(m[0]).id) || null;
  }
  if (rid && rels) {
    const re = /<Relationship\b[^>]*\/>/g;
    let r;
    while ((r = re.exec(rels))) {
      const a = attrs(r[0]);
      if (a.Id === rid && a.Target) {
        const target = a.Target.replace(/^\/?xl\//, '').replace(/^\//, '');
        const p = target.indexOf('xl/') === 0 ? target : 'xl/' + target;
        if (zip.names.includes(p)) return p;
      }
    }
  }
  const guess = zip.names.filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort();
  return guess[0] || null;
}

/* ---------- read one cell ---------- */
function cellFromSheet(sheetXml, pos, sst) {
  // rows may be sparse and cells may be sparse, so match on the r attribute
  const rowRe = new RegExp('<row\\b[^>]*\\br="' + (pos.row + 1) + '"[^>]*>([\\s\\S]*?)<\\/row>');
  const rm = sheetXml.match(rowRe);
  if (!rm) return { found: false };
  const inner = rm[1];
  const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let m;
  while ((m = cellRe.exec(inner))) {
    const a = attrs(m[1]);
    const ref = a.r;
    if (!ref) continue;
    const p = splitRef(ref);
    if (!p || p.row !== pos.row || p.col !== pos.col) continue;
    const body = m[2] || '';
    const type = a.t || 'n';
    if (type === 's') {
      const v = body.match(/<v>([\s\S]*?)<\/v>/);
      const idx = v ? parseInt(v[1], 10) : -1;
      return { found: true, text: idx >= 0 && sst[idx] != null ? sst[idx] : '', type: 'string' };
    }
    if (type === 'inlineStr') {
      let text = '';
      const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
      let t;
      while ((t = tRe.exec(body))) text += decodeXml(t[1]);
      return { found: true, text, type: 'string' };
    }
    if (type === 'str') {
      const v = body.match(/<v>([\s\S]*?)<\/v>/);
      return { found: true, text: v ? decodeXml(v[1]) : '', type: 'string' };
    }
    if (type === 'b') {
      const v = body.match(/<v>([\s\S]*?)<\/v>/);
      return { found: true, text: v && v[1] === '1' ? 'TRUE' : 'FALSE', type: 'bool' };
    }
    const v = body.match(/<v>([\s\S]*?)<\/v>/);
    return { found: true, text: v ? decodeXml(v[1]) : '', type: 'number' };
  }
  return { found: false };
}

/* number from a cell's text; "" when there is no usable number */
function numberOf(text) {
  const s = String(text == null ? '' : text).replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, d => String(d.charCodeAt(0) - 0x06f0));
  const cleaned = s.replace(/[^\d.eE+-]/g, '').replace(/(?!^)[+-]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/* main entry: buffer + "B2" -> {ok, value, raw} */
function readCell(buf, cell) {
  const pos = parseCell(cell);
  if (!pos) return { ok: false, code: 'badcell' };
  const zip = readZip(buf);
  const sheetPath = firstSheetPath(zip);
  if (!sheetPath) return { ok: false, code: 'nosheet' };
  const sst = sharedStrings(zip.read('xl/sharedStrings.xml'));
  const hit = cellFromSheet(zip.read(sheetPath) || '', pos, sst);
  if (!hit.found) return { ok: false, code: 'empty', sheet: sheetPath };
  const raw = String(hit.text == null ? '' : hit.text).trim();
  if (!raw) return { ok: false, code: 'empty', sheet: sheetPath };
  const num = numberOf(raw);
  if (num == null) return { ok: false, code: 'notanumber', sheet: sheetPath, raw };
  if (num < 0) return { ok: false, code: 'negative', sheet: sheetPath, raw };
  return { ok: true, value: Math.round(num * 100) / 100, raw, sheet: sheetPath };
}

module.exports = { readZip, readCell, parseCell, colIndex, splitRef, numberOf };
