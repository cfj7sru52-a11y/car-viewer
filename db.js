// IndexedDB の小さなラッパー。データはこの端末のブラウザ内だけに保存される。
const DB = (() => {
  const NAME = 'car-viewer';
  const VERSION = 1;
  let dbPromise;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('vehicles')) {
          db.createObjectStore('vehicles', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('records')) {
          const s = db.createObjectStore('records', { keyPath: 'id' });
          s.createIndex('vehicleId', 'vehicleId');
          s.createIndex('type', 'type');
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  async function tx(store, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      let result;
      Promise.resolve(fn(s)).then(r => { result = r; });
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  const reqP = req => new Promise((res, rej) => {
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  return {
    uid,
    getAll: store => tx(store, 'readonly', s => reqP(s.getAll())),
    get: (store, id) => tx(store, 'readonly', s => reqP(s.get(id))),
    put: (store, value) => tx(store, 'readwrite', s => reqP(s.put(value))),
    delete: (store, id) => tx(store, 'readwrite', s => reqP(s.delete(id))),
    async getMeta(key, fallback) {
      const row = await this.get('meta', key);
      return row ? row.value : fallback;
    },
    setMeta: (key, value) => tx('meta', 'readwrite', s => reqP(s.put({ key, value }))),
    // バックアップから戻す：全部を1回の処理で入れ替える（途中で失敗したら何も変わらない）
    async replaceAll({ vehicles, records, meta }) {
      const db = await open();
      return new Promise((resolve, reject) => {
        const t = db.transaction(['vehicles', 'records', 'meta'], 'readwrite');
        const vs = t.objectStore('vehicles'), rs = t.objectStore('records'), ms = t.objectStore('meta');
        vs.clear(); rs.clear(); ms.clear();
        vehicles.forEach(v => vs.put(v));
        records.forEach(r => rs.put(r));
        meta.forEach(m => ms.put(m));
        t.oncomplete = () => resolve();
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error || new Error('保存できませんでした'));
      });
    },
    async recordsFor(vehicleId) {
      return tx('records', 'readonly', s => reqP(s.index('vehicleId').getAll(vehicleId)));
    },
  };
})();
