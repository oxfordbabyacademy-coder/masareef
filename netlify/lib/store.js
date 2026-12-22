'use strict';
/* One small key/value store with two back ends: Netlify Blobs in production,
   a directory of json files when running locally. Same interface either way. */

const fs = require('fs');
const path = require('path');

const LOCAL_DIR = process.env.LOCAL_STORE_DIR || '';

function fileStore(dir) {
  const safe = s => String(s).replace(/[^A-Za-z0-9._@-]/g, '_');
  const p = (store, key) => path.join(dir, safe(store), safe(key) + '.json');
  return {
    async get(store, key) {
      try { return JSON.parse(fs.readFileSync(p(store, key), 'utf8')); } catch (e) { return null; }
    },
    async set(store, key, value) {
      fs.mkdirSync(path.join(dir, safe(store)), { recursive: true });
      fs.writeFileSync(p(store, key), JSON.stringify(value));
    },
    async del(store, key) {
      try { fs.unlinkSync(p(store, key)); } catch (e) { /* already gone */ }
    },
    async list(store) {
      try {
        return fs.readdirSync(path.join(dir, safe(store)))
          .filter(f => f.endsWith('.json')).map(f => f.slice(0, -5));
      } catch (e) { return []; }
    }
  };
}

let blobStore = null;
function blobs() {
  if (blobStore) return blobStore;
  // required only in the Netlify runtime; absent locally
  const { getStore } = require('@netlify/blobs');
  blobStore = {
    async get(store, key) {
      try { return await getStore(store).get(key, { type: 'json' }); } catch (e) { return null; }
    },
    async set(store, key, value) { await getStore(store).setJSON(key, value); },
    async del(store, key) { try { await getStore(store).delete(key); } catch (e) { /* gone */ } },
    async list(store) {
      try {
        const r = await getStore(store).list();
        return (r.blobs || []).map(b => b.key);
      } catch (e) { return []; }
    }
  };
  return blobStore;
}

function backend() {
  if (LOCAL_DIR) return fileStore(LOCAL_DIR);
  return blobs();
}

module.exports = {
  get: (store, key) => backend().get(store, key),
  set: (store, key, value) => backend().set(store, key, value),
  del: (store, key) => backend().del(store, key),
  list: store => backend().list(store)
};
