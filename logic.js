// 純函式：分帳、匯率換算、統計、CSV。不依賴瀏覽器 API，可在 Node 測試。

export const CATEGORIES = [
  { id: 'food', label: '餐飲', icon: '🍜' },
  { id: 'transport', label: '交通', icon: '🚆' },
  { id: 'lodging', label: '住宿', icon: '🛏️' },
  { id: 'ticket', label: '門票', icon: '🎫' },
  { id: 'shopping', label: '購物', icon: '🛍️' },
  { id: 'other', label: '其他', icon: '📝' },
];

export const CURRENCIES = ['TWD', 'JPY', 'KRW', 'USD', 'EUR', 'GBP', 'CNY', 'HKD', 'THB', 'SGD', 'MYR', 'VND', 'AUD'];

export const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

export const catOf = (id) => CATEGORIES.find((c) => c.id === id) || CATEGORIES[CATEGORIES.length - 1];

// 以「分」(cents) 為單位運算，避免浮點誤差
export const expenseHomeCents = (e) => Math.round(Number(e.amount || 0) * Number(e.rate || 1) * 100);

export function money(cents) {
  const v = cents / 100;
  return v.toLocaleString('zh-TW', {
    minimumFractionDigits: Number.isInteger(v) ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

// 依權重分配總額（最大餘數法），保證總和精確等於 totalCents
export function distribute(totalCents, weights) {
  const ids = Object.keys(weights).filter((id) => weights[id] > 0);
  const sum = ids.reduce((s, id) => s + weights[id], 0);
  const out = {};
  if (!ids.length || sum <= 0) return out;
  let used = 0;
  const rema = [];
  for (const id of ids) {
    const exact = (totalCents * weights[id]) / sum;
    const fl = Math.floor(exact);
    out[id] = fl;
    used += fl;
    rema.push([id, exact - fl]);
  }
  rema.sort((a, b) => b[1] - a[1]);
  let left = totalCents - used;
  for (let i = 0; left > 0; i = (i + 1) % rema.length, left--) out[rema[i][0]]++;
  return out;
}

// 該筆支出的分攤權重：僅計入仍存在的成員；若無則全員平分
export function shareWeights(expense, members) {
  const w = {};
  for (const m of members) {
    const v = Number(expense.shares?.[m.id] || 0);
    if (v > 0) w[m.id] = v;
  }
  if (Object.keys(w).length) return w;
  for (const m of members) w[m.id] = 1;
  return w;
}

// 每人淨額（分）：正 = 應收回，負 = 應付出；已扣除「已轉帳」紀錄
export function balances(trip, expenses, transfers = []) {
  const net = {};
  for (const m of trip.members) net[m.id] = 0;
  for (const e of expenses) {
    if (!(e.payerId in net)) continue;
    const total = expenseHomeCents(e);
    const parts = distribute(total, shareWeights(e, trip.members));
    net[e.payerId] += total;
    for (const [id, c] of Object.entries(parts)) net[id] -= c;
  }
  for (const t of transfers) {
    if (t.from in net && t.to in net) {
      net[t.from] += t.cents;
      net[t.to] -= t.cents;
    }
  }
  return net;
}

// 貪婪配對最大債務人與最大債權人，最多 n-1 筆轉帳
export function settle(net) {
  const cr = [];
  const db = [];
  for (const [id, v] of Object.entries(net)) {
    if (v > 0) cr.push([id, v]);
    else if (v < 0) db.push([id, -v]);
  }
  const res = [];
  while (db.length && cr.length) {
    db.sort((a, b) => b[1] - a[1]);
    cr.sort((a, b) => b[1] - a[1]);
    const amt = Math.min(db[0][1], cr[0][1]);
    res.push({ from: db[0][0], to: cr[0][0], cents: amt });
    db[0][1] -= amt;
    cr[0][1] -= amt;
    if (db[0][1] === 0) db.shift();
    if (cr[0][1] === 0) cr.shift();
  }
  return res;
}

export function summarize(trip, expenses) {
  const s = { total: 0, byCat: {}, byDay: {}, paid: {}, owed: {} };
  for (const m of trip.members) {
    s.paid[m.id] = 0;
    s.owed[m.id] = 0;
  }
  for (const e of expenses) {
    const c = expenseHomeCents(e);
    s.total += c;
    s.byCat[e.category] = (s.byCat[e.category] || 0) + c;
    s.byDay[e.date] = (s.byDay[e.date] || 0) + c;
    if (e.payerId in s.paid) s.paid[e.payerId] += c;
    const parts = distribute(c, shareWeights(e, trip.members));
    for (const [id, v] of Object.entries(parts)) s.owed[id] += v;
  }
  return s;
}

// CSV（含 BOM，Excel 才不會亂碼；文字開頭為 = + @ 時加單引號防公式注入）
export function toCSV(rows) {
  const cell = (v) => {
    let s = String(v ?? '');
    if (typeof v === 'string' && /^[=+@]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return '\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n');
}
