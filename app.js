import * as db from './db.js';
import {
  CATEGORIES, CURRENCIES, balances, settle, money, catOf, uid, summarize, expenseHomeCents, toCSV,
} from './logic.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app');
const dlg = $('#dlg');
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
let ctx = null; // 目前旅程的資料 {trip, items, expenses, transfers}

/* ---------- 小工具 ---------- */
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 2400);
}
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => ymd(new Date());
const parseYMD = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
function fmtDate(d) {
  if (!d) return '';
  const dt = parseYMD(d);
  return `${String(dt.getMonth() + 1).padStart(2, '0')}/${String(dt.getDate()).padStart(2, '0')}（${WEEK[dt.getDay()]}）`;
}
function daysBetween(a, b) {
  if (!a) return [];
  const out = [];
  let cur = parseYMD(a);
  const end = b ? parseYMD(b) : cur;
  for (let i = 0; i < 400 && cur <= end; i++) {
    out.push(ymd(cur));
    cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 1);
  }
  return out;
}
const safeName = (s) => String(s).replace(/[\\/:*?"<>|]/g, '_');

async function download(name, data, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  try {
    const file = new File([blob], name, { type: blob.type });
    // 手機上優先走系統分享選單（iOS PWA 直接下載常不順）
    if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] });
      return;
    }
  } catch (err) {
    if (err?.name === 'AbortError') return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

async function compressImage(file, max = 1400, q = 0.72) {
  try {
    const bmp = await createImageBitmap(file);
    const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * s);
    c.height = Math.round(bmp.height * s);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise((res) => c.toBlob((b) => res(b || file), 'image/jpeg', q));
  } catch {
    return file;
  }
}

function openDialog(html, onSubmit) {
  dlg.innerHTML = `<form method="dialog" id="f">${html}</form>`;
  const f = $('#f', dlg);
  f.addEventListener('submit', async (ev) => {
    if (ev.submitter?.value === 'cancel') return; // 交給 dialog 原生關閉
    ev.preventDefault();
    try {
      const ok = await onSubmit(new FormData(f), f);
      if (ok !== false) dlg.close();
    } catch (err) {
      console.error(err);
      toast('發生錯誤：' + err.message);
    }
  });
  dlg.showModal();
  return f;
}

async function showReceipt(id) {
  const r = await db.get('receipts', id);
  if (!r) return;
  const url = URL.createObjectURL(r.blob);
  const d = document.createElement('dialog');
  d.className = 'img';
  d.innerHTML = `<img src="${url}" alt="收據"><form method="dialog"><button class="primary block">關閉</button></form>`;
  d.addEventListener('close', () => { URL.revokeObjectURL(url); d.remove(); });
  document.body.append(d);
  d.showModal();
}

/* ---------- 主題與圖示 ---------- */
const THEMES = [
  ['forest', '森林', '#173e38', '#c8913a'], ['ocean', '海洋', '#1f4e79', '#d9923b'],
  ['rose', '玫瑰', '#8a3b52', '#d98a6a'], ['sunset', '暮光', '#a5492a', '#e0a33a'],
  ['ink', '墨黑', '#2e2e33', '#c4553b'],
];
function getTheme() { try { return localStorage.getItem('theme') || 'forest'; } catch { return 'forest'; } }
function applyTheme(id) {
  const t = THEMES.find((x) => x[0] === id) || THEMES[0];
  document.documentElement.dataset.theme = t[0];
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', t[2]);
  try { localStorage.setItem('theme', t[0]); } catch { /* ignore */ }
}
function themePicker() {
  const cur = getTheme();
  return `<div class="themes">${THEMES.map(([id, n, b, a]) =>
    `<button data-a="set-theme" data-id="${id}" class="${id === cur ? 'on' : ''}" title="${n}" aria-label="${n}"
      style="background:linear-gradient(135deg,${b} 50%,${a} 50%)"></button>`).join('')}</div>`;
}
const TAB_ICONS = {
  plan: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  expenses: '<path d="M4 7a2 2 0 0 1 2-2h12v4"/><path d="M4 7v10a2 2 0 0 0 2 2h14V9H6a2 2 0 0 1-2-2z"/><circle cx="16.5" cy="14" r="1"/>',
  budget: '<path d="M12 3a9 9 0 1 0 9 9h-9z"/><path d="M15 3.5A9 9 0 0 1 20.5 9H15z"/>',
  split: '<circle cx="9" cy="9" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><circle cx="17" cy="10" r="2.4"/><path d="M16 14.2a4.6 4.6 0 0 1 5 4.3"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>',
};

/* ---------- 路由與渲染 ---------- */
function parseHash() {
  const p = location.hash.replace(/^#\/?/, '').split('/');
  if (p[0] === 'trip' && p[1]) return { view: 'trip', id: p[1], tab: p[2] || 'expenses' };
  return { view: 'home' };
}

async function render() {
  const r = parseHash();
  if (r.view === 'home') { ctx = null; return renderHome(); }
  const trip = await db.get('trips', r.id);
  if (!trip) { location.hash = '#/'; return; }
  const [items, expenses, transfers] = await Promise.all([
    db.byTrip('items', trip.id), db.byTrip('expenses', trip.id), db.byTrip('transfers', trip.id),
  ]);
  ctx = { trip, items, expenses, transfers };
  renderTrip(r.tab);
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', render);

async function renderHome() {
  const trips = (await db.all('trips')).sort(
    (a, b) => (b.startDate || '').localeCompare(a.startDate || '') || b.createdAt - a.createdAt
  );
  const totals = {};
  for (const e of await db.all('expenses')) totals[e.tripId] = (totals[e.tripId] || 0) + expenseHomeCents(e);
  let persisted = false;
  try { persisted = await navigator.storage?.persisted?.(); } catch { /* ignore */ }
  app.innerHTML = `
  <header class="top"><h1>旅帳（本機版）</h1></header>
  <main>
    <p class="muted small">資料只存在這台裝置的瀏覽器（IndexedDB），不會上傳到任何伺服器。</p>
    ${trips.length ? trips.map((t) => `
      <a class="card trip" href="#/trip/${t.id}/expenses">
        <b>${esc(t.name)}</b>
        <span class="muted small">${esc(t.startDate || '')}${t.endDate ? ' ～ ' + esc(t.endDate) : ''}</span>
        <span class="amt">${esc(t.homeCurrency)} ${money(totals[t.id] || 0)}</span>
      </a>`).join('') : '<p class="empty">還沒有旅程，按下方新增。</p>'}
    <div class="row"><button class="primary block" data-a="new-trip">＋ 新增旅程</button></div>
    <h3>備份</h3>
    <div class="row">
      <button data-a="export-all">匯出全部備份（JSON）</button>
      <button data-a="import-all">匯入備份</button>
      <input type="file" id="importFile" accept="application/json,.json" hidden>
    </div>
    <h3>主題色</h3>${themePicker()}
    <p class="muted small">${persisted ? '已向瀏覽器要求持久保存。' : '尚未取得持久保存：清除瀏覽器資料可能遺失紀錄，請定期匯出備份。'}</p>
  </main>`;
}

function renderTrip(tab) {
  const { trip } = ctx;
  const tabs = [['plan', '行程'], ['expenses', '記帳'], ['budget', '預算'], ['split', '分攤'], ['settings', '設定']];
  const views = { plan: planView, expenses: expensesView, budget: budgetView, split: splitView, settings: settingsView };
  const body = (views[tab] || expensesView)();
  app.innerHTML = `
  <header class="top"><a href="#/" class="back" aria-label="返回">‹</a><h1>${esc(trip.name)}</h1>
    <button class="ghost" data-a="print" title="列印">🖨</button></header>
  <main>${body}</main>
  <nav class="tabbar">${tabs.map(([k, l]) =>
    `<a href="#/trip/${trip.id}/${k}" class="${k === tab || (!views[tab] && k === 'expenses') ? 'on' : ''}">
      <svg viewBox="0 0 24 24" aria-hidden="true">${TAB_ICONS[k]}</svg>${l}</a>`).join('')}</nav>`;
}

/* ---------- 各分頁 ---------- */
function planView() {
  const { trip, items } = ctx;
  const dates = new Set(daysBetween(trip.startDate, trip.endDate));
  items.forEach((i) => i.date && dates.add(i.date));
  const list = [...dates].sort();
  if (!list.length) {
    return `<p class="empty">請先到「設定」填寫旅程日期，或直接新增行程。</p>
      <button class="primary block" data-a="add-item" data-date="${today()}">＋ 新增行程</button>`;
  }
  return list.map((d, i) => {
    const its = items.filter((x) => x.date === d).sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));
    return `<section class="note day"><h3><span class="stamp">DAY ${i + 1}</span>${fmtDate(d)}</h3>
      ${its.map((x) => `
        <div class="item" data-a="edit-item" data-id="${x.id}">
          <span class="time">${esc(x.time || '—')}</span>
          <div><b>${esc(x.title)}</b>${x.note ? `<div class="muted small">${esc(x.note)}</div>` : ''}</div>
          ${x.cost ? `<span class="amt">${money(Math.round(x.cost * 100))}</span>` : ''}
        </div>`).join('') || '<p class="muted small">（空白）</p>'}
      <button class="ghost" data-a="add-item" data-date="${d}">＋ 新增</button></section>`;
  }).join('');
}

function expensesView() {
  const { trip, expenses } = ctx;
  const total = expenses.reduce((s, e) => s + expenseHomeCents(e), 0);
  const mname = (id) => trip.members.find((m) => m.id === id)?.name ?? '（已刪除）';
  const days = [...new Set(expenses.map((e) => e.date))].sort().reverse();
  const row = (e) => {
    const c = catOf(e.category);
    const foreign = e.currency !== trip.homeCurrency;
    return `<div class="item" data-a="edit-exp" data-id="${e.id}">
      <span class="ico">${c.icon}</span>
      <div><b>${esc(e.title)}</b>
        <div class="muted small">${c.label} · ${esc(mname(e.payerId))}付${e.receiptId ? ' · 📎' : ''}</div></div>
      <div class="right"><span class="amt">${money(expenseHomeCents(e))}</span>
        ${foreign ? `<span class="muted small">${esc(e.currency)} ${money(Math.round(e.amount * 100))} × ${e.rate}</span>` : ''}</div>
    </div>`;
  };
  const dayNo = (d) => { const i = daysBetween(trip.startDate, trip.endDate || trip.startDate).indexOf(d); return i >= 0 ? `DAY ${i + 1}` : '記帳'; };
  return `<div class="summary"><span>總支出</span><b>${esc(trip.homeCurrency)} ${money(total)}</b></div>
  <button class="primary block" data-a="add-exp">＋ 新增支出</button>
  ${days.length ? days.map((d) => {
    const es = expenses.filter((e) => e.date === d).sort((a, b) => b.createdAt - a.createdAt);
    const dt = es.reduce((s, e) => s + expenseHomeCents(e), 0);
    return `<section class="note"><h3><span class="stamp">${dayNo(d)}</span>${fmtDate(d)}
      <span class="day-total">${money(dt)}</span></h3>${es.map(row).join('')}</section>`;
  }).join('') : '<p class="empty">還沒有支出，今天花了什麼？</p>'}`;
}

function budgetView() {
  const { trip, expenses } = ctx;
  const s = summarize(trip, expenses);
  const tb = Math.round((trip.totalBudget || 0) * 100);
  const bar = (spent, bud) => {
    if (!bud) return '';
    return `<div class="bar ${spent > bud ? 'over' : ''}"><i style="width:${Math.min(100, Math.round((spent / bud) * 100))}%"></i></div>`;
  };
  return `<div class="summary"><span>總預算（${esc(trip.homeCurrency)}）</span>
    <input type="number" inputmode="decimal" min="0" step="any" data-a="set-total-budget" value="${trip.totalBudget || ''}" placeholder="未設定"></div>
  <p>已花 <b>${money(s.total)}</b>${tb ? `，${s.total > tb ? '超支' : '還可用'} <b class="${s.total > tb ? 'neg' : 'pos'}">${money(Math.abs(tb - s.total))}</b>` : ''}</p>
  ${bar(s.total, tb)}
  <h3>分類預算</h3>
  ${CATEGORIES.map((c) => {
    const sp = s.byCat[c.id] || 0;
    const b = trip.budgets?.[c.id] || 0;
    return `<div class="catrow"><span>${c.icon} ${c.label}</span><span class="muted small">${money(sp)}</span>
      <input type="number" inputmode="decimal" min="0" step="any" data-a="set-cat-budget" data-cat="${c.id}" value="${b || ''}" placeholder="預算">
      ${bar(sp, Math.round(b * 100))}</div>`;
  }).join('')}
  <h3>每日花費</h3>
  ${Object.keys(s.byDay).sort().map((d) => `<div class="catrow"><span>${fmtDate(d)}</span><b>${money(s.byDay[d])}</b></div>`).join('')
    || '<p class="muted small">尚無資料</p>'}`;
}

function splitView() {
  const { trip, expenses, transfers } = ctx;
  const net = balances(trip, expenses, transfers);
  const s = summarize(trip, expenses);
  const name = (id) => esc(trip.members.find((m) => m.id === id)?.name ?? '?');
  const sug = settle(net);
  return `<h3>每人收支（${esc(trip.homeCurrency)}）</h3>
  <table class="tbl"><tr><th>成員</th><th>已付</th><th>應分攤</th><th>淨額</th></tr>
  ${trip.members.map((m) => {
    const n = net[m.id] || 0;
    return `<tr><td>${esc(m.name)}</td><td>${money(s.paid[m.id] || 0)}</td><td>${money(s.owed[m.id] || 0)}</td>
      <td class="${n > 0 ? 'pos' : n < 0 ? 'neg' : ''}">${n > 0 ? '+' : ''}${money(n)}</td></tr>`;
  }).join('')}</table>
  <p class="muted small">淨額已扣除已記錄的轉帳。正數＝應收回，負數＝應付出。</p>
  <h3>建議轉帳${sug.length ? `（${sug.length} 筆）` : ''}</h3>
  ${sug.length ? sug.map((t) => `
    <div class="item" style="cursor:default"><div><b>${name(t.from)}</b> → <b>${name(t.to)}</b></div>
      <div class="right"><span class="amt">${esc(trip.homeCurrency)} ${money(t.cents)}</span>
        <button data-a="mark-paid" data-from="${t.from}" data-to="${t.to}" data-cents="${t.cents}">標記已轉帳</button></div></div>`).join('')
    : '<p class="empty">已結清 🎉</p>'}
  ${transfers.length ? `<h3>已轉帳紀錄</h3>${[...transfers].sort((a, b) => b.at - a.at).map((t) => `
    <div class="item" style="cursor:default"><div>${name(t.from)} → ${name(t.to)}
      <div class="muted small">${new Date(t.at).toLocaleString('zh-TW')}</div></div>
      <div class="right"><span class="amt">${money(t.cents)}</span>
        <button class="ghost" data-a="undo-paid" data-id="${t.id}">撤銷</button></div></div>`).join('')}` : ''}`;
}

function settingsView() {
  const { trip, expenses } = ctx;
  const used = expenses.map((e) => e.currency).filter((c) => c !== trip.homeCurrency);
  const curs = [...new Set([...used, ...Object.keys(trip.rates || {})])];
  return `<h3>主題色</h3>${themePicker()}
  <h3>旅程資料</h3>
  <button data-a="edit-trip">編輯名稱／日期</button>
  <h3>成員</h3>
  ${trip.members.map((m) => `<div class="item" style="cursor:default"><span style="flex:1">${esc(m.name)}</span>
    <button class="ghost" data-a="rename-member" data-id="${m.id}">改名</button>
    <button class="ghost" data-a="del-member" data-id="${m.id}">刪除</button></div>`).join('')}
  <button data-a="add-member">＋ 新增成員</button>
  <h3>預設匯率（1 外幣 = ? ${esc(trip.homeCurrency)}）</h3>
  ${curs.map((c) => `<div class="catrow" style="grid-template-columns:1fr 140px"><span>${esc(c)}</span>
    <input type="number" inputmode="decimal" step="any" min="0" data-a="set-rate" data-cur="${esc(c)}" value="${trip.rates?.[c] ?? ''}"></div>`).join('')
    || '<p class="muted small">尚未設定外幣。</p>'}
  <div class="row"><select id="newRateCur" style="width:auto">${CURRENCIES.filter((c) => c !== trip.homeCurrency).map((c) => `<option>${c}</option>`).join('')}</select>
    <button data-a="add-rate">新增幣別</button></div>
  <p class="muted small">匯率為手動輸入。每筆支出會保留記帳當下的匯率，之後修改預設值不影響既有紀錄。</p>
  <h3>匯出</h3>
  <div class="row"><button data-a="csv-exp">支出 CSV</button><button data-a="csv-plan">行程 CSV</button>
    <button data-a="export-trip">此旅程備份 JSON</button></div>
  <h3>危險區</h3><button class="danger" data-a="del-trip">刪除此旅程</button>`;
}

/* ---------- 對話框 ---------- */
function tripDialog(trip) {
  const isNew = !trip;
  const t = trip || { name: '', startDate: today(), endDate: '', homeCurrency: 'TWD' };
  openDialog(`<h2>${isNew ? '新增旅程' : '編輯旅程'}</h2>
    <label>名稱<input name="name" required value="${esc(t.name)}" placeholder="例：京都楓葉 5 日"></label>
    <div class="grid2"><label>出發日<input type="date" name="start" value="${esc(t.startDate)}"></label>
      <label>回程日<input type="date" name="end" value="${esc(t.endDate)}"></label></div>
    ${isNew ? `<label>主要幣別（結算用）<select name="home">${CURRENCIES.map((c) => `<option ${c === 'TWD' ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      <label>旅伴（用逗號或換行分隔）<textarea name="members" rows="2" required placeholder="我, 小明, 小華"></textarea></label>` : ''}
    <menu><button value="cancel" formnovalidate>取消</button><button class="primary">儲存</button></menu>`,
  async (fd) => {
    const name = fd.get('name').trim();
    const start = fd.get('start');
    const end = fd.get('end');
    if (end && start && end < start) { toast('回程日不可早於出發日'); return false; }
    if (isNew) {
      const names = [...new Set(fd.get('members').split(/[,，、\n]/).map((s) => s.trim()).filter(Boolean))];
      if (!names.length) { toast('至少需要一位成員'); return false; }
      const nt = {
        id: uid(), name, startDate: start, endDate: end, homeCurrency: fd.get('home'),
        members: names.map((n) => ({ id: uid(), name: n })), budgets: {}, totalBudget: 0, rates: {}, createdAt: Date.now(),
      };
      await db.put('trips', nt);
      location.hash = `#/trip/${nt.id}/expenses`;
    } else {
      Object.assign(trip, { name, startDate: start, endDate: end });
      await db.put('trips', trip);
      await render();
    }
  });
}

function itemDialog(item, date) {
  const it = item || { date, time: '', title: '', note: '', cost: '' };
  const f = openDialog(`<h2>${item ? '編輯行程' : '新增行程'}</h2>
    <div class="grid2"><label>日期<input type="date" name="date" required value="${esc(it.date)}"></label>
      <label>時間<input type="time" name="time" value="${esc(it.time)}"></label></div>
    <label>標題<input name="title" required value="${esc(it.title)}"></label>
    <label>備註<textarea name="note" rows="2">${esc(it.note)}</textarea></label>
    <label>預估花費（${esc(ctx.trip.homeCurrency)}，選填）<input type="number" name="cost" inputmode="decimal" min="0" step="any" value="${esc(it.cost || '')}"></label>
    <menu>${item ? '<button type="button" class="danger" data-del>刪除</button>' : ''}
      <button value="cancel" formnovalidate>取消</button><button class="primary">儲存</button></menu>`,
  async (fd) => {
    const o = {
      ...(item || { id: uid(), tripId: ctx.trip.id, createdAt: Date.now() }),
      date: fd.get('date'), time: fd.get('time'), title: fd.get('title').trim(),
      note: fd.get('note').trim(), cost: Number(fd.get('cost')) || 0,
    };
    await db.put('items', o);
    await render();
  });
  f.querySelector('[data-del]')?.addEventListener('click', async () => {
    if (!confirm('刪除此行程？')) return;
    await db.del('items', item.id);
    dlg.close();
    await render();
  });
}

function expDialog(exp) {
  const { trip } = ctx;
  const isNew = !exp;
  const cur0 = trip.lastCurrency || trip.homeCurrency;
  const e = exp || {
    date: today(), title: '', category: 'food', currency: cur0, amount: '',
    rate: cur0 === trip.homeCurrency ? 1 : trip.rates?.[cur0] || '',
    payerId: trip.members[0].id, shares: Object.fromEntries(trip.members.map((m) => [m.id, 1])),
    note: '', receiptId: null,
  };
  const curOpts = [...new Set([trip.homeCurrency, ...CURRENCIES, e.currency])];
  let removeReceipt = false;
  const f = openDialog(`<h2>${isNew ? '新增支出' : '編輯支出'}</h2>
    <label>項目<input name="title" required value="${esc(e.title)}"></label>
    <div class="grid2"><label>日期<input type="date" name="date" required value="${esc(e.date)}"></label>
      <label>分類<select name="category">${CATEGORIES.map((c) => `<option value="${c.id}" ${c.id === e.category ? 'selected' : ''}>${c.icon} ${c.label}</option>`).join('')}</select></label></div>
    <div class="grid3">
      <label>幣別<select name="currency">${curOpts.map((c) => `<option ${c === e.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      <label>金額<input type="number" name="amount" required inputmode="decimal" min="0" step="any" value="${esc(e.amount)}"></label>
      <label>匯率→${esc(trip.homeCurrency)}<input type="number" name="rate" required inputmode="decimal" min="0" step="any" value="${esc(e.rate)}"></label></div>
    <p class="muted small" id="homeTotal"></p>
    <label>付款人<select name="payer">${trip.members.map((m) => `<option value="${m.id}" ${m.id === e.payerId ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
    <fieldset><legend>分攤（勾選參與者；右側為比例，預設 1）</legend>
      ${trip.members.map((m) => `<div class="shr"><label class="chk"><input type="checkbox" name="in_${m.id}" ${(e.shares?.[m.id] || 0) > 0 ? 'checked' : ''}> ${esc(m.name)}</label>
        <input type="number" name="w_${m.id}" min="0" step="any" inputmode="decimal" value="${(e.shares?.[m.id] || 0) > 0 ? e.shares[m.id] : 1}" aria-label="${esc(m.name)}的比例"></div>`).join('')}
    </fieldset>
    <label>收據照片<input type="file" name="receipt" accept="image/*"></label>
    ${e.receiptId ? `<div id="rcpt" class="muted small">已有收據
      <button type="button" class="ghost" data-view-r>查看</button><button type="button" class="ghost" data-rm-r>移除</button></div>` : ''}
    <label>備註<input name="note" value="${esc(e.note)}"></label>
    <menu>${exp ? '<button type="button" class="danger" data-del>刪除</button>' : ''}
      <button value="cancel" formnovalidate>取消</button><button class="primary">儲存</button></menu>`,
  async (fd) => {
    const amount = Number(fd.get('amount'));
    const rate = Number(fd.get('rate'));
    if (!(amount > 0) || !(rate > 0)) { toast('金額與匯率需大於 0'); return false; }
    const shares = {};
    for (const m of trip.members) {
      if (fd.get('in_' + m.id)) {
        const w = Number(fd.get('w_' + m.id));
        if (w > 0) shares[m.id] = w;
      }
    }
    if (!Object.keys(shares).length) { toast('至少選一位參與者'); return false; }
    let receiptId = removeReceipt ? null : e.receiptId;
    const file = fd.get('receipt');
    if (file && file.size) {
      const rid = uid();
      await db.put('receipts', { id: rid, blob: await compressImage(file) });
      if (e.receiptId) await db.del('receipts', e.receiptId);
      receiptId = rid;
    } else if (removeReceipt && e.receiptId) {
      await db.del('receipts', e.receiptId);
    }
    const cur = fd.get('currency');
    const o = {
      ...(exp || { id: uid(), tripId: trip.id, createdAt: Date.now() }),
      title: fd.get('title').trim(), date: fd.get('date'), category: fd.get('category'),
      currency: cur, amount, rate, payerId: fd.get('payer'), shares,
      note: fd.get('note').trim(), receiptId,
    };
    await db.put('expenses', o);
    trip.rates = trip.rates || {};
    if (cur !== trip.homeCurrency && !trip.rates[cur]) trip.rates[cur] = rate;
    trip.lastCurrency = cur;
    await db.put('trips', trip);
    await render();
  });

  const el = f.elements;
  const upd = () => {
    const a = Number(el.amount.value);
    const r = Number(el.rate.value);
    $('#homeTotal', f).textContent = a && r ? `≈ ${trip.homeCurrency} ${money(Math.round(a * r * 100))}` : '';
  };
  el.currency.addEventListener('change', () => {
    const c = el.currency.value;
    el.rate.value = c === trip.homeCurrency ? 1 : trip.rates?.[c] || '';
    upd();
  });
  el.amount.addEventListener('input', upd);
  el.rate.addEventListener('input', upd);
  upd();

  f.querySelector('[data-view-r]')?.addEventListener('click', () => showReceipt(e.receiptId));
  f.querySelector('[data-rm-r]')?.addEventListener('click', () => {
    removeReceipt = true;
    $('#rcpt', f).textContent = '儲存後將移除收據。';
  });
  f.querySelector('[data-del]')?.addEventListener('click', async () => {
    if (!confirm('刪除此筆支出？')) return;
    if (exp.receiptId) await db.del('receipts', exp.receiptId);
    await db.del('expenses', exp.id);
    dlg.close();
    await render();
  });
}

/* ---------- 匯出 ---------- */
function expensesCSV() {
  const { trip, expenses } = ctx;
  const nm = (id) => trip.members.find((m) => m.id === id)?.name ?? '';
  const rows = [['日期', '項目', '分類', '幣別', '金額', '匯率', `金額(${trip.homeCurrency})`, '付款人', '分攤成員×比例', '備註']];
  [...expenses].sort((a, b) => a.date.localeCompare(b.date)).forEach((e) => rows.push([
    e.date, e.title, catOf(e.category).label, e.currency, e.amount, e.rate,
    (expenseHomeCents(e) / 100).toFixed(2), nm(e.payerId),
    Object.entries(e.shares || {}).map(([id, w]) => `${nm(id)}×${w}`).join(' '), e.note || '',
  ]));
  return toCSV(rows);
}
function planCSV() {
  const rows = [['日期', '時間', '標題', '備註', '預估花費']];
  [...ctx.items].sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')))
    .forEach((i) => rows.push([i.date, i.time, i.title, i.note, i.cost || '']));
  return toCSV(rows);
}

/* ---------- 事件 ---------- */
document.addEventListener('click', async (ev) => {
  const el = ev.target.closest('[data-a]');
  if (!el || el.tagName === 'INPUT') return;
  const a = el.dataset.a;
  const { trip, items, expenses, transfers } = ctx || {};
  try {
    switch (a) {
      case 'set-theme': applyTheme(el.dataset.id); return render();
      case 'new-trip': return tripDialog();
      case 'edit-trip': return tripDialog(trip);
      case 'add-item': return itemDialog(null, el.dataset.date);
      case 'edit-item': return itemDialog(items.find((i) => i.id === el.dataset.id));
      case 'add-exp': return expDialog();
      case 'edit-exp': return expDialog(expenses.find((x) => x.id === el.dataset.id));
      case 'mark-paid':
        await db.put('transfers', {
          id: uid(), tripId: trip.id, from: el.dataset.from, to: el.dataset.to,
          cents: Number(el.dataset.cents), at: Date.now(),
        });
        toast('已記錄轉帳');
        return render();
      case 'undo-paid':
        await db.del('transfers', el.dataset.id);
        return render();
      case 'add-member': {
        const n = (prompt('成員名稱') || '').trim();
        if (!n) return;
        trip.members.push({ id: uid(), name: n });
        await db.put('trips', trip);
        return render();
      }
      case 'rename-member': {
        const m = trip.members.find((x) => x.id === el.dataset.id);
        const n = (prompt('新名稱', m.name) || '').trim();
        if (!n) return;
        m.name = n;
        await db.put('trips', trip);
        return render();
      }
      case 'del-member': {
        const id = el.dataset.id;
        if (trip.members.length <= 1) return toast('至少保留一位成員');
        const used = expenses.some((x) => x.payerId === id || (x.shares?.[id] || 0) > 0)
          || transfers.some((t) => t.from === id || t.to === id);
        if (used) return toast('此成員已有記帳或轉帳紀錄，無法刪除（可改名）');
        if (!confirm('刪除此成員？')) return;
        trip.members = trip.members.filter((m) => m.id !== id);
        await db.put('trips', trip);
        return render();
      }
      case 'add-rate': {
        const c = $('#newRateCur').value;
        trip.rates = trip.rates || {};
        if (!(c in trip.rates)) trip.rates[c] = null;
        await db.put('trips', trip);
        return render();
      }
      case 'csv-exp': return download(`${safeName(trip.name)}-支出.csv`, expensesCSV(), 'text/csv');
      case 'csv-plan': return download(`${safeName(trip.name)}-行程.csv`, planCSV(), 'text/csv');
      case 'export-trip':
        return download(`${safeName(trip.name)}-備份.json`, JSON.stringify(await db.exportData(trip.id)), 'application/json');
      case 'export-all':
        return download(`旅帳備份-${today()}.json`, JSON.stringify(await db.exportData()), 'application/json');
      case 'import-all': return $('#importFile').click();
      case 'del-trip':
        if (!confirm(`確定刪除「${trip.name}」？所有行程、支出與收據都會移除，無法復原。\n建議先匯出備份。`)) return;
        await db.deleteTrip(trip.id);
        location.hash = '#/';
        return;
      case 'print': return window.print();
      default:
    }
  } catch (err) {
    console.error(err);
    toast('發生錯誤：' + err.message);
  }
});

document.addEventListener('change', async (ev) => {
  const el = ev.target;
  try {
    if (el.id === 'importFile') {
      const f = el.files[0];
      if (!f) return;
      const n = await db.importData(JSON.parse(await f.text()));
      el.value = '';
      toast(`已匯入 ${n} 趟旅程`);
      return render();
    }
    const a = el.dataset?.a;
    if (!a || !ctx) return;
    const { trip } = ctx;
    if (a === 'set-total-budget') trip.totalBudget = Number(el.value) || 0;
    else if (a === 'set-cat-budget') (trip.budgets ||= {})[el.dataset.cat] = Number(el.value) || 0;
    else if (a === 'set-rate') (trip.rates ||= {})[el.dataset.cur] = Number(el.value) || null;
    else return;
    await db.put('trips', trip);
    await render();
  } catch (err) {
    console.error(err);
    toast('發生錯誤：' + err.message);
  }
});

/* ---------- 啟動 ---------- */
applyTheme(getTheme());
const secure = location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname);
if ('serviceWorker' in navigator && secure) navigator.serviceWorker.register('sw.js').catch(() => {});
try { navigator.storage?.persist?.(); } catch { /* ignore */ }
render();
