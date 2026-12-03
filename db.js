// IndexedDB 封裝：所有資料只存在本機瀏覽器，不會送到任何伺服器。

const NAME = 'travel-ledger-local';
const VER = 1;
let dbp;

export function open() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(NAME, VER);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('trips', { keyPath: 'id' });
      for (const s of ['items', 'expenses', 'transfers']) {
        const st = d.createObjectStore(s, { keyPath: 'id' });
        st.createIndex('tripId', 'tripId');
      }
      d.createObjectStore('receipts', { keyPath: 'id' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}

const wrap = (req) =>
  new Promise((res, rej) => {
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });

async function store(name, mode = 'readonly') {
  const d = await open();
  return d.transaction(name, mode).objectStore(name);
}

export const put = async (s, o) => wrap((await store(s, 'readwrite')).put(o));
export const get = async (s, id) => wrap((await store(s)).get(id));
export const del = async (s, id) => wrap((await store(s, 'readwrite')).delete(id));
export const all = async (s) => wrap((await store(s)).getAll());
export const byTrip = async (s, tripId) => wrap((await store(s)).index('tripId').getAll(tripId));

export async function deleteTrip(tripId) {
  const [items, exps, trs] = await Promise.all([
    byTrip('items', tripId),
    byTrip('expenses', tripId),
    byTrip('transfers', tripId),
  ]);
  const d = await open();
  await new Promise((res, rej) => {
    const tx = d.transaction(['trips', 'items', 'expenses', 'transfers', 'receipts'], 'readwrite');
    tx.objectStore('trips').delete(tripId);
    items.forEach((i) => tx.objectStore('items').delete(i.id));
    trs.forEach((t) => tx.objectStore('transfers').delete(t.id));
    exps.forEach((e) => {
      tx.objectStore('expenses').delete(e.id);
      if (e.receiptId) tx.objectStore('receipts').delete(e.receiptId);
    });
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error);
  });
}

const blobToDataURL = (b) =>
  new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });

// 匯出全部（或單一旅程）為可攜 JSON，收據以 dataURL 內嵌
export async function exportData(tripId) {
  const trips = tripId ? [await get('trips', tripId)] : await all('trips');
  const ids = new Set(trips.map((t) => t.id));
  const pick = async (s) => (await all(s)).filter((x) => ids.has(x.tripId));
  const [items, expenses, transfers] = await Promise.all([pick('items'), pick('expenses'), pick('transfers')]);
  const rids = new Set(expenses.map((e) => e.receiptId).filter(Boolean));
  const receipts = [];
  for (const r of await all('receipts')) {
    if (rids.has(r.id)) receipts.push({ id: r.id, type: r.blob.type, data: await blobToDataURL(r.blob) });
  }
  return {
    app: 'travel-ledger-local',
    version: 1,
    exportedAt: new Date().toISOString(),
    trips,
    items,
    expenses,
    transfers,
    receipts,
  };
}

// 匯入：以 id 合併（相同 id 會被覆蓋）
export async function importData(obj) {
  if (obj?.app !== 'travel-ledger-local') throw new Error('不是本程式的備份檔');
  for (const s of ['trips', 'items', 'expenses', 'transfers']) {
    for (const o of obj[s] || []) await put(s, o);
  }
  for (const r of obj.receipts || []) {
    const blob = await (await fetch(r.data)).blob();
    await put('receipts', { id: r.id, blob });
  }
  return (obj.trips || []).length;
}
