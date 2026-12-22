'use strict';
/* Central Bank of Egypt exchange rates.
   Fix for the stale figures: the page is fetched with a cache buster and with
   no-cache headers, the answer is never allowed to sit in a shared cache, and
   a fresh read is attempted every ten minutes instead of every six hours.
   If the bank cannot be read, the last good number and its date stay. */

const { json } = require('../lib/util');
const store = require('../lib/store');

const CBE_URL = 'https://www.cbe.org.eg/en/economic-research/statistics/exchange-rates';
const SOURCE = 'Central Bank of Egypt';
const FRESH_FOR_MS = 10 * 60 * 1000;      // one upstream read per ten minutes at most
const KEEP_LAST = 'rates/last-good';

const NAMES = {
  'US Dollar': 'USD', 'US Dollar ': 'USD',
  'Euro': 'EUR',
  'Pound Sterling': 'GBP', 'British Pound': 'GBP',
  'Saudi Riyal': 'SAR',
  'UAE Dirham': 'AED',
  'Kuwaiti Dinar': 'KWD',
  'Qatari Riyal': 'QAR',
  'Bahraini Dinar': 'BHD',
  'Omani Riyal': 'OMR',
  'Jordanian Dinar': 'JOD',
  'Swiss Franc': 'CHF',
  'Chinese yuan': 'CNY', 'Chinese Yuan': 'CNY',
  'Japanese Yen 100': 'JPY100'
};

const MONTHS = {jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12};

function stripTags(s) { return String(s).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim(); }

function isoFromText(text) {
  const m = String(text || '').match(/(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})/);
  if (!m) return null;
  const mon = MONTHS[m[2].toLowerCase()];
  if (!mon) return null;
  const d = String(parseInt(m[1], 10)).padStart(2, '0');
  const mo = String(mon).padStart(2, '0');
  return m[3] + '-' + mo + '-' + d;
}

/* the page is one table of Currency | Buy | Sell, under a line carrying the date */
function parsePage(html) {
  const text = String(html || '');
  const desc = (text.match(/class="table-desc"[^>]*>([\s\S]{0,160}?)</) || [])[1];
  const taken_on = isoFromText(stripTags(desc || '')) || isoFromText(stripTags(text.slice(0, 20000)));
  const rates = {};
  const rowRe = /<tr[^>]*class="[^"]*content-height[^"]*"[^>]*>([\s\S]*?)<\/tr>/g;
  let row;
  while ((row = rowRe.exec(text))) {
    const cells = [];
    const cellRe = /<td[^>]*>([\s\S]*?)<\/td>/g;
    let c;
    while ((c = cellRe.exec(row[1]))) cells.push(stripTags(c[1]));
    if (cells.length < 3) continue;
    const code = NAMES[cells[0]];
    if (!code) continue;
    const buy = Number(cells[1].replace(/,/g, ''));
    const sell = Number(cells[2].replace(/,/g, ''));
    if (!(sell > 0)) continue;
    rates[code] = {
      buy: buy > 0 ? Math.round(buy * 10000) / 10000 : null,
      sell: Math.round(sell * 10000) / 10000
    };
  }
  if (!taken_on || !Object.keys(rates).length) return null;
  return { taken_on, rates };
}

async function readBank() {
  const bust = CBE_URL + '?v=' + Date.now() + '&cb=' + Math.random().toString(36).slice(2, 8);
  const res = await fetch(bust, {
    headers: {
      'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36',
      'cache-control': 'no-cache, no-store, max-age=0',
      pragma: 'no-cache',
      accept: 'text/html,application/xhtml+xml'
    },
    redirect: 'follow'
  });
  if (!res.ok) throw new Error('cbe http ' + res.status);
  const html = await res.text();
  const parsed = parsePage(html);
  if (!parsed) throw new Error('cbe parse');
  return parsed;
}

exports.handler = async (event) => {
  const q = (event && event.queryStringParameters) || {};
  const force = q.refresh === '1';
  let cached = null;
  try { cached = await store.get('rates', KEEP_LAST); } catch (e) { cached = null; }

  const cachedAt = cached && cached.fetched_at ? Date.parse(cached.fetched_at) : 0;
  if (!force && cached && cachedAt && (Date.now() - cachedAt) < FRESH_FOR_MS) {
    return json(200, Object.assign({}, cached, { cached: true, stale: false }));
  }

  try {
    const fresh = await readBank();
    const payload = {
      ok: true,
      source: SOURCE,
      source_url: CBE_URL,
      base: 'EGP',
      taken_on: fresh.taken_on,
      fetched_at: new Date().toISOString(),
      stale: false,
      rates: fresh.rates,
      previous_fetched_at: cached && cached.fetched_at ? cached.fetched_at : null
    };
    try { await store.set('rates', KEEP_LAST, payload); } catch (e) { /* the read still stands */ }
    return json(200, payload);
  } catch (err) {
    if (cached) {
      return json(200, Object.assign({}, cached, {
        ok: true, stale: true, cached: true,
        error: String(err && err.message || 'read failed'),
        previous_fetched_at: cached.fetched_at || null
      }));
    }
    return json(502, { ok: false, error: String(err && err.message || 'read failed'), source: SOURCE });
  }
};

exports._test = { parsePage, isoFromText, NAMES };
