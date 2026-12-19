'use strict';

const APP_VERSION = 'v1.4.1'; // sw.js の VERSION と合わせる

/* ---------- 定数と小さな道具 ---------- */
const FUEL_TYPES = ['レギュラー', 'ハイオク', '軽油'];

const $ = (sel, root = document) => root.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// 数字の欄：全角数字・カンマ・空白も受け付ける（「4,475」「１２３」など）。数字でなければ null
const num = v => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).normalize('NFKC').replace(/[,\s]/g, '');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
const yen = v => v == null ? '—' : '¥' + Math.round(v).toLocaleString('ja-JP');
const km = v => v == null ? '—' : Math.round(v).toLocaleString('ja-JP') + ' km';
const fmt1 = v => v == null ? '—' : v.toFixed(1);
const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dateJa = s => {
  if (!s) return '';
  const [y, m, d] = s.split('-').map(Number);
  return `${y}年${m}月${d}日`;
};
const monthKey = s => s.slice(0, 7);
const monthJa = k => { const [y, m] = k.split('-').map(Number); return `${y}年${m}月`; };

/* ---------- 状態 ---------- */
const state = {
  tab: 'home',
  filter: 'all',
  vehicles: [],
  vehicle: null,
  records: [],
  chemicals: [], // 洗車ケミカルのマニュアル（車に関係なく共通）
};

async function load() {
  const vehicles = await DB.getAll('vehicles');
  vehicles.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  const currentId = await DB.getMeta('currentVehicleId', null);
  state.vehicles = vehicles;
  state.vehicle = vehicles.find(v => v.id === currentId) || vehicles[0] || null;
  state.records = state.vehicle ? await DB.recordsFor(state.vehicle.id) : [];
  const chems = await DB.getMeta('chemicals', []);
  state.chemicals = Array.isArray(chems) ? chems : [];
  if (!state.dilutionCalc) {
    const dc = await DB.getMeta('dilutionCalc', null);
    state.dilutionCalc = { water: typeof dc?.water === 'string' ? dc.water : '10', dilution: typeof dc?.dilution === 'string' ? dc.dilution : '' };
  }
}

async function switchVehicle(id) {
  await DB.setMeta('currentVehicleId', id);
  await load();
  render();
}

/* ---------- 計算 ---------- */
// 走行距離の昇順（同じなら日付順）に並べた給油記録
function fuelSorted() {
  return state.records
    .filter(r => r.type === 'fuel')
    .slice()
    .sort((a, b) => (a.odometer - b.odometer) || a.date.localeCompare(b.date));
}

const RECENT_WINDOW = 5;

// i番目より前の w 回分の給油で走った距離 ÷ その w 回の給油量（累積法）
function spanEconomy(list, i, w) {
  const from = i - w;
  if (from < 0) return null;
  const dist = list[i].odometer - list[from].odometer;
  let liters = 0;
  for (let k = from; k < i; k++) liters += list[k].liters || 0;
  return dist > 0 && liters > 0 ? dist / liters : null;
}

/*
 * 燃費の計算
 * - 満タン給油どうしの間は「満タン法」で正確に出す（exact: true）
 * - それ以外は「前回入れた量で次の給油までに走った距離」を目安として出す（exact: false）
 *   金額指定・継ぎ足しでも給油を続けて記録すれば、回数が増えるほど平均は正確になる
 * - 平均：最初の給油から最新の給油までの距離 ÷ 最新を除く全給油量（累積法）
 * - 最近：直近5回分で同じ計算
 */
function computeEconomy() {
  const list = fuelSorted();
  const byId = {};
  let lastFullIdx = -1;
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    if (i > 0) {
      if (r.fullTank && lastFullIdx >= 0) {
        const dist = r.odometer - list[lastFullIdx].odometer;
        let liters = 0;
        for (let k = lastFullIdx + 1; k <= i; k++) liters += list[k].liters || 0;
        if (dist > 0 && liters > 0) byId[r.id] = { kmpl: dist / liters, exact: true };
      }
      if (!byId[r.id]) {
        const v = spanEconomy(list, i, 1);
        if (v != null) byId[r.id] = { kmpl: v, exact: false };
      }
    }
    if (r.fullTank) lastFullIdx = i;
  }
  const n = list.length;
  const avg = n >= 2 ? spanEconomy(list, n - 1, n - 1) : null;
  const recent = n >= 2 ? spanEconomy(list, n - 1, Math.min(RECENT_WINDOW, n - 1)) : null;
  // グラフ用：各給油時点での直近5回平均（ばらつきをならす）
  const points = [];
  for (let i = 1; i < n; i++) {
    const v = spanEconomy(list, i, Math.min(RECENT_WINDOW, i));
    if (v != null) points.push({ date: list[i].date, kmpl: v });
  }
  return { byId, points, recent, avg, count: n };
}

function currentOdometer() {
  const fromRecords = state.records.reduce((m, r) => Math.max(m, r.odometer || 0), 0);
  return Math.max(fromRecords, vehicleOdometer(state.vehicle) || 0) || null;
}

// 車両情報に入れた総走行距離（以前の「購入時の距離」も読めるようにする）
function vehicleOdometer(v) {
  return v?.odometer ?? v?.purchaseOdometer ?? null;
}

function costByMonth() {
  const map = {};
  for (const r of state.records) {
    if (r.cost == null) continue;
    const k = monthKey(r.date);
    map[k] = (map[k] || 0) + r.cost;
  }
  return map;
}

/* ---------- 描画 ---------- */
const TITLES = { home: 'ホーム', records: '記録', tires: 'タイヤ', wash: '洗車', stats: '集計', settings: '設定' };

function render() {
  $('#page-title').textContent = TITLES[state.tab];
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === state.tab));
  $('#fab').hidden = ['settings', 'tires', 'wash'].includes(state.tab);
  const sw = $('#vehicle-switch');
  sw.hidden = !state.vehicle;
  if (state.vehicle) sw.querySelector('span').textContent = state.vehicle.name;
  const view = $('#view');
  if (!state.vehicle) {
    view.innerHTML = renderWelcome();
    return;
  }
  view.innerHTML = ({ home: renderHome, records: renderRecords, tires: renderTires, wash: renderWash, stats: renderStats, settings: renderSettings })[state.tab]();
}

function renderWelcome() {
  return `
    <div class="card welcome">
      <div class="welcome-icon">🚗</div>
      <h2>Car Viewer へようこそ</h2>
      <p>まず愛車を登録しましょう。登録したら、右下の「＋」から給油や整備などを記録できます。</p>
      <button class="btn primary" data-action="edit-vehicle">愛車を登録する</button>
    </div>
    <p class="note">記録はこのiPhoneの中だけに保存されます。Safariの共有ボタンから「ホーム画面に追加」して使うのがおすすめです。</p>`;
}

function renderHome() {
  const v = state.vehicle;
  const eco = computeEconomy();
  const odo = currentOdometer();
  const thisMonth = costByMonth()[monthKey(todayStr())] || 0;
  const recent = state.records.slice().sort(byDateDesc).slice(0, 5);
  const upcoming = computeUpcoming(state.records, v, odo);
  return `
    <button class="card hero" data-action="pick-vehicle">
      ${v.photo ? `<img class="hero-photo" src="${esc(v.photo)}" alt="">` : `<div class="hero-photo placeholder">🚗</div>`}
      <div class="hero-text">
        <div class="hero-name">${esc(v.name)}</div>
        <div class="hero-sub">${esc([v.model, v.year && v.year + '年式', v.plate].filter(Boolean).join(' · '))}</div>
      </div>
      <span class="hero-switch">${state.vehicles.length > 1 ? '切り替え' : '＋ 追加'}</span>
    </button>

    <div class="stat-grid">
      <div class="stat"><div class="stat-label">総走行距離</div><div class="stat-value">${odo ? Math.round(odo).toLocaleString('ja-JP') : '—'}<small> km</small></div></div>
      <div class="stat"><div class="stat-label">最近の燃費<span class="sub">（直近${RECENT_WINDOW}回）</span></div><div class="stat-value">${fmt1(eco.recent)}<small> km/L</small></div></div>
      <div class="stat"><div class="stat-label">平均燃費</div><div class="stat-value">${fmt1(eco.avg)}<small> km/L</small></div></div>
      <div class="stat"><div class="stat-label">今月の費用</div><div class="stat-value">${yen(thisMonth)}</div></div>
    </div>

    <h3 class="section-title">これからの予定</h3>
    ${upcoming.length ? `<div class="list">${upcoming.map(upcomingRow).join('')}</div>`
      : `<div class="empty small">車検・保険の満了日やオイル交換などを記録すると、ここに期限が出ます。</div>`}

    <h3 class="section-title">最近の記録</h3>
    ${recent.length ? `<div class="list">${recent.map(r => recordRow(r, eco)).join('')}</div>`
      : `<div class="empty">まだ記録がありません。右下の「＋」から記録しましょう。</div>`}
    ${eco.count === 1 ? `<p class="note">燃費は次の給油を記録すると表示されます。満タンでなくても、給油のたびに記録を続けると回数が増えるほど正確になります。</p>` : ''}
  `;
}

function upcomingRow(it) {
  const cls = it.overdue ? 'due over' : it.soon ? 'due soon' : 'due';
  const when = [it.dueDate && dateJa(it.dueDate), it.dueOdo != null && km(it.dueOdo)].filter(Boolean).join(' / ');
  return `
    <button class="row" ${it.id ? `data-action="edit-record" data-id="${esc(it.id)}"` : 'data-action="edit-vehicle"'}>
      <span class="row-icon">${it.overdue ? '⚠️' : '📅'}</span>
      <span class="row-main">
        <span class="row-title">${esc(it.title)}${it.note ? `<small class="tag">${esc(it.note)}</small>` : ''}</span>
        <span class="row-sub">${esc(when)}</span>
      </span>
      <span class="${cls}">${esc(it.text || upcomingText(it))}</span>
    </button>`;
}

const byDateDesc = (a, b) => b.date.localeCompare(a.date) || (b.odometer || 0) - (a.odometer || 0);

function recordRow(r, eco) {
  const t = RECORD_TYPES[r.type] || { label: r.type, icon: '•' };
  let title = t.label;
  const sub = r.odometer != null ? [km(r.odometer)] : [];
  if (r.type !== 'fuel') {
    const d = describeRecord(r);
    title = d.title;
    sub.push(...d.extra.filter(Boolean));
  } else {
    title = `給油 ${fmt1(r.liters)} L`;
    if (r.fullTank) sub.push('満タン');
    const e = eco.byId[r.id];
    if (e) sub.push(`${e.exact ? '' : '約'}${fmt1(e.kmpl)} km/L`);
  }
  return `
    <button class="row" data-action="edit-record" data-id="${esc(r.id)}">
      ${r.type === 'tire' ? tireIcon(r) : `<span class="row-icon">${t.icon}</span>`}
      <span class="row-main">
        <span class="row-title">${esc(title)}</span>
        <span class="row-sub">${esc([dateJa(r.date), ...sub].join(' · '))}</span>
      </span>
      <span class="row-amount">${yen(r.cost)}</span>
    </button>`;
}

function renderRecords() {
  if (!state.records.length) return `<div class="empty">まだ記録がありません。右下の「＋」から記録しましょう。</div>`;
  const eco = computeEconomy();
  const present = TYPE_ORDER.filter(k => state.records.some(r => r.type === k));
  if (state.filter !== 'all' && !present.includes(state.filter)) state.filter = 'all';
  const filterBar = `<div class="filter-bar">
    ${['all', ...present].map(k => `<button class="filter ${state.filter === k ? 'on' : ''}" data-action="filter" data-type="${k}">${k === 'all' ? 'すべて' : RECORD_TYPES[k].label}</button>`).join('')}
  </div>`;
  const sorted = state.records.filter(r => state.filter === 'all' || r.type === state.filter).sort(byDateDesc);
  const groups = {};
  for (const r of sorted) (groups[monthKey(r.date)] ||= []).push(r);
  return filterBar + Object.entries(groups).map(([k, rs]) => {
    const total = rs.reduce((s, r) => s + (r.cost || 0), 0);
    return `
      <div class="group-head"><span>${monthJa(k)}</span><span>${yen(total)}</span></div>
      <div class="list">${rs.map(r => recordRow(r, eco)).join('')}</div>`;
  }).join('');
}

function renderStats() {
  const eco = computeEconomy();
  const months = costByMonth();
  const sum = rs => rs.reduce((s, r) => s + (r.cost || 0), 0);
  const totalCost = sum(state.records);
  const year = todayStr().slice(0, 4);
  const yearCost = sum(state.records.filter(r => r.date.startsWith(year)));
  const odos = state.records.map(r => r.odometer).filter(v => v != null);
  const distance = odos.length >= 2 ? Math.max(...odos) - Math.min(...odos) : null;
  const perKm = distance > 0 ? totalCost / distance : null;
  const period = state.statsPeriod || 'year';
  const inPeriod = state.records.filter(r => period === 'all' || r.date.startsWith(year));
  const byType = TYPE_ORDER.map(k => ({ k, v: sum(inPeriod.filter(r => r.type === k)) })).filter(x => x.v > 0);
  const periodTotal = byType.reduce((s, x) => s + x.v, 0);
  const maxType = Math.max(1, ...byType.map(x => x.v));
  const monthKeys = lastMonths(6);
  const maxMonth = Math.max(1, ...monthKeys.map(k => months[k] || 0));

  return `
    <div class="stat-grid">
      <div class="stat"><div class="stat-label">平均燃費</div><div class="stat-value">${fmt1(eco.avg)}<small> km/L</small></div></div>
      <div class="stat"><div class="stat-label">1kmあたりの費用</div><div class="stat-value">${perKm != null ? '¥' + perKm.toFixed(1) : '—'}</div></div>
      <div class="stat"><div class="stat-label">今年の費用</div><div class="stat-value">${yen(yearCost)}</div></div>
      <div class="stat"><div class="stat-label">費用の合計</div><div class="stat-value">${yen(totalCost)}</div></div>
    </div>
    ${distance > 0 ? `<p class="note">1kmあたりの費用は、記録期間に走った ${km(distance)} で全費用を割った値です。</p>` : ''}

    <div class="section-title with-toggle">
      <span>種類別の費用</span>
      <span class="seg">
        <button class="${period === 'year' ? 'on' : ''}" data-action="stats-period" data-period="year">${year}年</button>
        <button class="${period === 'all' ? 'on' : ''}" data-action="stats-period" data-period="all">すべて</button>
      </span>
    </div>
    <div class="card">
      ${byType.length ? byType.map(x => `<div class="bar-row wide">
          <span class="bar-label">${RECORD_TYPES[x.k].icon} ${RECORD_TYPES[x.k].label}</span>
          <span class="bar-track"><span class="bar-fill" style="width:${(x.v / maxType * 100).toFixed(1)}%"></span></span>
          <span class="bar-value">${yen(x.v)}</span>
        </div>`).join('') + `<div class="bar-total"><span>合計</span><span>${yen(periodTotal)}</span></div>`
        : `<div class="empty inline">この期間の費用はまだありません。</div>`}
    </div>

    <h3 class="section-title">燃費の推移</h3>
    <div class="card chart-card">
      ${eco.points.length >= 2 ? economyChart(eco.points)
        : `<div class="empty inline">給油を3回以上記録するとグラフが表示されます。</div>`}
    </div>

    <h3 class="section-title">月別の費用（直近6か月）</h3>
    <div class="card">
      ${monthKeys.map(k => {
        const v = months[k] || 0;
        return `<div class="bar-row">
          <span class="bar-label">${Number(k.slice(5))}月</span>
          <span class="bar-track"><span class="bar-fill" style="width:${(v / maxMonth * 100).toFixed(1)}%"></span></span>
          <span class="bar-value">${yen(v)}</span>
        </div>`;
      }).join('')}
    </div>`;
}

function vehicleThumb(v) {
  return v.photo ? `<img class="row-icon photo" src="${esc(v.photo)}" alt="">` : `<span class="row-icon">🚗</span>`;
}

function openVehiclePicker() {
  openSheet(`
    <div class="sheet-head">
      <span></span><h2>車を選ぶ</h2>
      <button type="button" class="link" data-action="close">閉じる</button>
    </div>
    <div class="list">
      ${state.vehicles.map(v => `
      <button class="row" data-action="select-vehicle" data-id="${esc(v.id)}">
        ${vehicleThumb(v)}
        <span class="row-main"><span class="row-title">${esc(v.name)}</span><span class="row-sub">${esc([v.model, v.plate].filter(Boolean).join(' · ') || ' ')}</span></span>
        ${v.id === state.vehicle.id ? '<span class="check">✓</span>' : ''}
      </button>`).join('')}
      <button class="row" data-action="new-vehicle">
        <span class="row-icon">＋</span>
        <span class="row-main"><span class="row-title">車を追加</span></span>
      </button>
    </div>`);
}

function lastMonths(n) {
  const d = new Date();
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const x = new Date(d.getFullYear(), d.getMonth() - i, 1);
    out.push(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

function economyChart(points) {
  const W = 340, H = 180, P = { l: 34, r: 12, t: 14, b: 26 };
  const ys = points.map(p => p.kmpl);
  let lo = Math.floor(Math.min(...ys) - 1), hi = Math.ceil(Math.max(...ys) + 1);
  if (hi - lo < 4) { lo -= 2; hi += 2; }
  lo = Math.max(0, lo);
  const x = i => P.l + (points.length === 1 ? 0 : i * (W - P.l - P.r) / (points.length - 1));
  const y = v => P.t + (hi - v) * (H - P.t - P.b) / (hi - lo);
  const ticks = [lo, (lo + hi) / 2, hi];
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.kmpl).toFixed(1)}`).join(' ');
  const first = points[0].date, last = points[points.length - 1].date;
  return `
    <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="燃費の推移">
      ${ticks.map(t => `<line class="grid" x1="${P.l}" x2="${W - P.r}" y1="${y(t)}" y2="${y(t)}"/>
        <text class="axis" x="${P.l - 6}" y="${y(t) + 4}" text-anchor="end">${fmt1(t)}</text>`).join('')}
      <path class="line" d="${path}"/>
      ${points.map((p, i) => `<circle class="dot" cx="${x(i)}" cy="${y(p.kmpl)}" r="3.5"/>`).join('')}
      <text class="axis" x="${P.l}" y="${H - 6}">${esc(first.replaceAll('-', '/'))}</text>
      <text class="axis" x="${W - P.r}" y="${H - 6}" text-anchor="end">${esc(last.replaceAll('-', '/'))}</text>
    </svg>
    <div class="chart-caption">単位：km/L（各給油時点での直近${RECENT_WINDOW}回の平均）</div>`;
}

function renderSettings() {
  return `
    <h3 class="section-title">愛車</h3>
    <div class="list">
      ${state.vehicles.map(v => `
      <button class="row" data-action="edit-vehicle" data-id="${esc(v.id)}">
        ${vehicleThumb(v)}
        <span class="row-main"><span class="row-title">${esc(v.name)}</span><span class="row-sub">${v.id === state.vehicle.id ? '表示中 · ' : ''}車両情報を編集</span></span>
        <span class="chev">›</span>
      </button>`).join('')}
      <button class="row" data-action="new-vehicle">
        <span class="row-icon">＋</span>
        <span class="row-main"><span class="row-title">車を追加</span></span>
      </button>
    </div>

    <h3 class="section-title">データ</h3>
    <div class="list">
      <button class="row" data-action="export">
        <span class="row-icon">⬆️</span>
        <span class="row-main"><span class="row-title">バックアップを書き出す</span><span class="row-sub">記録をファイルに保存（ファイルAppなどへ）</span></span>
      </button>
      <label class="row">
        <span class="row-icon">⬇️</span>
        <span class="row-main"><span class="row-title">バックアップから戻す</span><span class="row-sub">書き出したファイルを読み込む（今のデータは置き換え）</span></span>
        <input type="file" accept="application/json,.json" data-action="import" hidden>
      </label>
    </div>
    <p class="note">記録はこのiPhoneの中だけに保存されます。ホーム画面に追加したアプリから使うと、データが消えにくくなります。機種変更の前にはバックアップを書き出してください。</p>
    <p class="note center">Car Viewer ${APP_VERSION}</p>`;
}

/* ---------- シート（入力画面） ---------- */
// iPhone では 100vh や起動直後の innerHeight が実際に見えている高さとずれることがあり、
// キーボードが出ると見えている範囲（visualViewport）だけが縮んで上にずれる。
// 見えている範囲の高さと下端の位置を CSS に渡し、シートを常にその中に収める（見出しが画面外に出ないように）。
function setAppHeight() {
  const vv = window.visualViewport;
  const h = vv ? vv.height : window.innerHeight;
  const top = vv ? vv.offsetTop : 0;
  const layoutH = document.documentElement.clientHeight || window.innerHeight;
  const root = document.documentElement.style;
  root.setProperty('--app-h', `${Math.round(h)}px`);
  root.setProperty('--vv-bottom', `${Math.max(0, Math.round(layoutH - top - h))}px`);
}
// キーボードが出るとシートが縮み、入力中の欄がシートの見える範囲の外に押し出されることがある
// （特に下のほうの「手順」「メモ」）。シートの中だけをスクロールして、入力中の欄を見える位置に戻す。
function keepFocusVisible() {
  const el = document.activeElement;
  const body = el?.closest?.('.sheet-body');
  if (!body || !el.matches('input, textarea, select')) return;
  const b = body.getBoundingClientRect(), r = el.getBoundingClientRect();
  const m = 16;
  if (r.top < b.top + m) body.scrollTop -= b.top + m - r.top;
  else if (r.bottom > b.bottom - m) body.scrollTop += Math.min(r.bottom - (b.bottom - m), r.top - (b.top + m));
}
function onViewportChange() {
  setAppHeight();
  requestAnimationFrame(keepFocusVisible);
}
document.addEventListener('focusin', e => {
  if (!e.target.closest?.('.sheet-body')) return;
  // キーボードが出きるまで少しかかるので、何回か確かめる
  [60, 300, 600].forEach(t => setTimeout(onViewportChange, t));
});
setAppHeight();
window.addEventListener('resize', setAppHeight);
window.addEventListener('orientationchange', () => setTimeout(setAppHeight, 300));
window.visualViewport?.addEventListener('resize', onViewportChange);
window.visualViewport?.addEventListener('scroll', setAppHeight);

function openSheet(html, onMount) {
  const sheet = $('#sheet');
  clearTimeout(closeSheet._t);
  sheet.innerHTML = html;
  // 見出し（キャンセル・保存）は固定し、それ以外を .sheet-body に入れてスクロールさせる
  const body = document.createElement('div');
  body.className = 'sheet-body';
  [...sheet.children].filter(el => !el.classList.contains('sheet-head')).forEach(el => body.appendChild(el));
  sheet.appendChild(body);
  setAppHeight();
  document.documentElement.classList.add('sheet-open'); // 後ろの画面がスクロールしてシートがずれないようにする
  sheet.hidden = false;
  $('#sheet-backdrop').hidden = false;
  requestAnimationFrame(() => { sheet.classList.add('open'); $('#sheet-backdrop').classList.add('open'); });
  onMount && onMount(sheet);
  attachHistoryPicks(sheet);
  normalizeDigitInputs(sheet);
}

/* 金額・距離などの整数欄は pattern="[0-9]*" でiPhoneにテンキーを出す。
 * 貼り付けなどで全角数字やカンマ・空白が入っても、そのまま保存できるよう直す。 */
function normalizeDigitInputs(sheet) {
  sheet.querySelectorAll('input[pattern="[0-9]*"]').forEach(el => el.addEventListener('change', () => {
    const v = el.value.replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xFEE0)).replace(/[,，\s]/g, '');
    if (v !== el.value) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }
  }));
}

/* ---------- 場所・店舗を過去の入力から選ぶ ----------
 * data-history="種類:項目"（例 fuel:station）を付けた入力欄の下に、
 * その種類の記録で前に入れた値をボタンで並べる（全車両から、新しく使った順）。
 * 押すと入力欄に入り、もう一度押すと消える。手で入力してもよい。 */
const HISTORY_PICK_MAX = 8;
async function attachHistoryPicks(sheet) {
  const inputs = [...sheet.querySelectorAll('input[data-history]')];
  if (!inputs.length) return;
  const all = await DB.getAll('records');
  if (!sheet.contains(inputs[0])) return; // 読み込み中にシートが閉じた・差し替わった
  for (const input of inputs) {
    const [type, field] = input.dataset.history.split(':');
    const seen = new Map(); // 値 → いちばん新しく使った日付
    for (const r of all) {
      if (r.type !== type) continue;
      const v = String(r[field] ?? '').trim();
      if (!v) continue;
      const key = `${r.date || ''}\t${r.updatedAt || 0}`;
      if (!seen.has(v) || seen.get(v) < key) seen.set(v, key);
    }
    const names = [...seen.entries()].sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0)).map(e => e[0]);
    if (!names.length) continue;
    const listId = `hist-${type}-${field}`;
    input.setAttribute('list', listId);
    const box = document.createElement('div');
    box.className = 'prod-picks history-picks';
    box.innerHTML = `<div class="prod-picks-head">🕘 前に入れた${esc(input.dataset.historyLabel || '場所')}から選ぶ</div>
      <div class="chips">${names.slice(0, HISTORY_PICK_MAX).map(n => `<button type="button" class="filter" data-hist-pick data-name="${esc(n)}">${esc(n)}</button>`).join('')}</div>
      <datalist id="${esc(listId)}">${names.map(n => `<option value="${esc(n)}">`).join('')}</datalist>`;
    const anchor = input.closest('.field-row') || input.closest('.field');
    anchor.after(box);
    const sync = () => box.querySelectorAll('[data-hist-pick]').forEach(b => {
      const on = b.dataset.name === input.value.trim();
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
    });
    box.addEventListener('click', e => {
      const b = e.target.closest('[data-hist-pick]');
      if (!b) return;
      input.value = input.value.trim() === b.dataset.name ? '' : b.dataset.name;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      sync();
    });
    input.addEventListener('input', sync);
    sync();
  }
}

function closeSheet() {
  const sheet = $('#sheet');
  sheet.classList.remove('open');
  $('#sheet-backdrop').classList.remove('open');
  closeSheet._t = setTimeout(() => { document.documentElement.classList.remove('sheet-open'); sheet.hidden = true; $('#sheet-backdrop').hidden = true; sheet.innerHTML = ''; }, 220);
}

function closeSheetNow() {
  const sheet = $('#sheet');
  sheet.classList.remove('open');
  $('#sheet-backdrop').classList.remove('open');
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.classList.remove('show'); setTimeout(() => { t.hidden = true; }, 250); }, 1800);
}

function sheetHeader(title, saveLabel = '保存') {
  return `<div class="sheet-head">
    <button type="button" class="link" data-action="close">キャンセル</button>
    <h2>${esc(title)}</h2>
    <button type="submit" class="link strong" form="sheet-form">${esc(saveLabel)}</button>
  </div>`;
}

const WIPER_POSITIONS = [
  { key: 'driver', label: '運転席側', placeholder: '例：650mm、品番 ○○' },
  { key: 'passenger', label: '助手席側', placeholder: '例：400mm' },
  { key: 'rear', label: 'リア', placeholder: '例：300mm（なければ空欄）' },
];
// 車両情報に入れた適合ワイパーゴム（入っているものだけ）
const wiperSummary = v => WIPER_POSITIONS.filter(w => v?.wipers?.[w.key]).map(w => `${w.label} ${v.wipers[w.key]}`);

// vehicle を渡すと編集、渡さないと新規登録
function openVehicleForm(vehicle) {
  const v = vehicle || {};
  const isNew = !vehicle;
  // 表示中の車なら、記録から分かる最新の距離を出す
  const odoNow = isNew ? null : v.id === state.vehicle?.id ? currentOdometer() : vehicleOdometer(v);
  openSheet(`
    ${sheetHeader(isNew ? (state.vehicles.length ? '車を追加' : '愛車を登録') : '車両情報')}
    <form id="sheet-form" class="form" autocomplete="off">
      <div class="photo-pick">
        <img id="photo-preview" ${v.photo ? `src="${esc(v.photo)}"` : 'hidden'} alt="">
        <label class="btn">写真を選ぶ<input type="file" accept="image/*" id="photo-input" hidden></label>
      </div>
      <label class="field"><span>名前（必須）</span><input name="name" required value="${esc(v.name)}" placeholder="例：マイカー"></label>
      <label class="field"><span>車種・型式</span><input name="model" value="${esc(v.model)}" placeholder="例：プリウス ZVW50"></label>
      <div class="field-row">
        <label class="field"><span>年式</span><input name="year" inputmode="numeric" pattern="[0-9]*" value="${esc(v.year)}" placeholder="2020"></label>
        <label class="field"><span>ナンバー</span><input name="plate" value="${esc(v.plate)}" placeholder="品川 300 あ 12-34"></label>
      </div>
      <div class="field-row">
        <label class="field"><span>購入日</span><input name="purchaseDate" type="date" value="${esc(v.purchaseDate)}"></label>
        <label class="field"><span>今の総走行距離（km）</span><input name="odometer" inputmode="numeric" pattern="[0-9]*" value="${esc(odoNow ?? '')}" placeholder="メーターの数字"></label>
      </div>
      <p class="hint">メーター（オドメーター）の数字です。給油などを記録すると、そのときの距離で自動的に更新されます。</p>
      <div class="field-row">
        <label class="field"><span>タンク容量（L）</span><input name="tankCapacity" inputmode="decimal" value="${esc(v.tankCapacity)}"></label>
        <label class="field"><span>いつもの油種</span><select name="fuelType">${FUEL_TYPES.map(f => `<option ${f === (v.fuelType || 'レギュラー') ? 'selected' : ''}>${f}</option>`).join('')}</select></label>
      </div>
      <label class="field"><span>駆動方式</span><select name="drive">${['FF', '4WD', 'FR'].map(d => `<option ${d === (v.drive || 'FF') ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
      <p class="hint">タイヤのローテーション順が、駆動方式に合わせて自動で切り替わります。</p>
      <label class="field"><span>車検の満了日</span><input name="shakenExpiry" type="date" value="${esc(v.shakenExpiry)}"></label>
      <p class="hint">車検証の「有効期間の満了する日」です。ホームの「これからの予定」に出ます。車検を記録すると、そちらの次回予定日が優先されます。</p>
      <div class="sub-form">
        <div class="prod-head">適合ワイパーゴム</div>
        ${WIPER_POSITIONS.map(w => `<label class="field"><span>${w.label}</span><input name="wiper-${w.key}" value="${esc(v.wipers?.[w.key])}" placeholder="${w.placeholder}"></label>`).join('')}
        <p class="hint">品番や長さを入れておくと、ワイパーゴム交換を記録するときに表示されます。</p>
      </div>
      <button type="submit" class="btn primary">保存する</button>
      ${isNew ? '' : `<button type="button" class="btn danger" data-action="delete-vehicle" data-id="${esc(v.id)}">この車と記録を削除</button>`}
    </form>`, sheet => {
    let photo = v.photo || null;
    $('#photo-input', sheet).addEventListener('change', async e => {
      const file = e.target.files[0];
      if (!file) return;
      photo = await resizeImage(file, 900);
      const img = $('#photo-preview', sheet);
      img.src = photo; img.hidden = false;
    });
    $('#sheet-form', sheet).addEventListener('submit', async e => {
      e.preventDefault();
      const f = new FormData(e.target);
      const vehicle = {
        id: v.id || DB.uid(),
        name: f.get('name').trim(),
        model: f.get('model').trim(),
        year: f.get('year').trim(),
        plate: f.get('plate').trim(),
        purchaseDate: f.get('purchaseDate'),
        odometer: num(f.get('odometer')),
        tankCapacity: num(f.get('tankCapacity')),
        fuelType: f.get('fuelType'),
        shakenExpiry: f.get('shakenExpiry') || '',
        drive: f.get('drive') || 'FF',
        wipers: Object.fromEntries(WIPER_POSITIONS.map(w => [w.key, f.get(`wiper-${w.key}`).trim()])),
        photo,
        createdAt: v.createdAt || Date.now(),
      };
      if (!vehicle.name) return;
      await DB.put('vehicles', vehicle);
      if (isNew) await DB.setMeta('currentVehicleId', vehicle.id);
      await load();
      closeSheet();
      render();
      toast(isNew && state.vehicles.length > 1 ? `${vehicle.name} に切り替えました` : '保存しました');
    });
  });
}

async function deleteVehicle(id) {
  const v = state.vehicles.find(x => x.id === id);
  if (!v) return;
  const recs = await DB.recordsFor(id);
  if (!confirm(`「${v.name}」と記録 ${recs.length} 件を削除します。元に戻せません。よろしいですか？`)) return;
  for (const r of recs) await DB.delete('records', r.id);
  await DB.delete('vehicles', id);
  const rest = state.vehicles.filter(x => x.id !== id);
  await DB.setMeta('currentVehicleId', rest[0]?.id || null);
  await load();
  closeSheet();
  render();
  toast('削除しました');
}

function openFuelForm(rec) {
  const isNew = !rec;
  const lastFuel = fuelSorted().slice(-1)[0];
  const r = rec || {
    date: todayStr(),
    odometer: null,
    liters: null,
    unitPrice: lastFuel?.unitPrice ?? null,
    // いつも金額指定で入れているなら、前回の金額を初期値にする
    cost: lastFuel && !lastFuel.fullTank ? lastFuel.cost : null,
    fullTank: lastFuel ? !!lastFuel.fullTank : false,
    fuelType: state.vehicle.fuelType || 'レギュラー',
    station: lastFuel?.station || '',
    memo: '',
  };
  const odoHint = currentOdometer();
  openSheet(`
    ${sheetHeader(isNew ? '給油を記録' : '給油記録')}
    <form id="sheet-form" class="form" autocomplete="off">
      ${isNew ? `<div class="receipt">
        <label class="btn wide receipt-btn">📷 レシートから読み取る<input type="file" accept="image/*" id="receipt-input" hidden></label>
        <p class="hint" id="receipt-status" hidden></p>
      </div>` : ''}
      <div class="field-row">
        <label class="field"><span>日付</span><input name="date" type="date" required value="${esc(r.date)}"></label>
        <label class="field"><span>走行距離（km）</span><input name="odometer" inputmode="numeric" pattern="[0-9]*" required value="${esc(r.odometer ?? '')}" placeholder="${odoHint ? Math.round(odoHint) : ''}"></label>
      </div>
      <div class="field-row three">
        <label class="field"><span>金額（円）</span><input name="cost" inputmode="numeric" pattern="[0-9]*" value="${esc(r.cost ?? '')}"></label>
        <label class="field"><span>単価（円/L）</span><input name="unitPrice" inputmode="decimal" value="${esc(r.unitPrice ?? '')}"></label>
        <label class="field"><span>給油量（L）</span><input name="liters" inputmode="decimal" required value="${esc(r.liters ?? '')}"></label>
      </div>
      <p class="hint">3つのうち2つを入れると、残りを自動で計算します。レシートに給油量があればそれを優先してください。</p>
      <label class="switch-row"><span>満タンにした</span><input type="checkbox" name="fullTank" ${r.fullTank ? 'checked' : ''}><span class="switch"></span></label>
      <p class="hint">金額指定でも燃費は出ます（給油を続けて記録するほど正確になります）。満タンにした回どうしの間は、より正確な満タン法で計算します。</p>
      <div class="field-row">
        <label class="field"><span>油種</span><select name="fuelType">${FUEL_TYPES.map(f => `<option ${f === r.fuelType ? 'selected' : ''}>${f}</option>`).join('')}</select></label>
        <label class="field"><span>スタンド</span><input name="station" value="${esc(r.station)}" placeholder="例：ENEOS ○○店" data-history="fuel:station" data-history-label="スタンド"></label>
      </div>
      <label class="field"><span>メモ</span><textarea name="memo" rows="2">${esc(r.memo)}</textarea></label>
      ${isNew ? '' : `<button type="button" class="btn danger" data-action="delete-record" data-id="${esc(rec.id)}">この記録を削除</button>`}
    </form>`, sheet => {
    const form = $('#sheet-form', sheet);
    const L = form.liters, U = form.unitPrice, C = form.cost;
    // 手で入れた順を覚えておき、直近に入れた2つから残り1つを計算する
    const touched = [];
    if (r.cost != null) touched.push('cost');
    if (r.unitPrice != null) touched.push('unitPrice');
    if (r.liters != null && !isNew) touched.push('liters');
    const fields = { cost: C, unitPrice: U, liters: L };
    const recalc = () => {
      const given = touched.filter(k => num(fields[k].value) != null).slice(-2);
      if (given.length < 2) return;
      const c = num(C.value), u = num(U.value), l = num(L.value);
      if (!given.includes('liters') && u > 0) L.value = (c / u).toFixed(2);
      else if (!given.includes('cost')) C.value = Math.round(l * u);
      else if (!given.includes('unitPrice') && l > 0) U.value = (c / l).toFixed(1);
    };
    for (const [k, el] of Object.entries(fields)) {
      el.addEventListener('input', () => {
        const i = touched.indexOf(k);
        if (i >= 0) touched.splice(i, 1);
        touched.push(k);
        recalc();
      });
    }

    // レシートの写真から読み取る（iPhoneの中で処理）
    const receipt = $('#receipt-input', sheet);
    if (receipt) receipt.addEventListener('change', async () => {
      const file = receipt.files[0];
      receipt.value = '';
      if (!file) return;
      const status = $('#receipt-status', sheet);
      const say = msg => { status.textContent = msg; status.hidden = false; };
      const btn = receipt.closest('.receipt-btn');
      btn.classList.add('busy');
      say('読み取りの準備中…（初めてのときは読み取り用のデータをダウンロードするので少しかかります）');
      try {
        const text = await readReceiptText(file, m => {
          if (m.status === 'recognizing text') say(`読み取り中… ${Math.round((m.progress || 0) * 100)}%`);
        });
        const got = parseFuelReceipt(text);
        const filled = [];
        const put = (el, v, label) => { el.value = v; el.classList.add('ocr-filled'); filled.push(label); };
        if (got.date) put(form.date, got.date, '日付');
        // 金額・単価・量：読めたものを入れ、2つだけなら残りを計算する
        const found = [];
        if (got.cost != null) { put(C, got.cost, '金額'); found.push('cost'); }
        if (got.unitPrice != null) { put(U, got.unitPrice, '単価'); found.push('unitPrice'); }
        if (got.liters != null) { put(L, got.liters.toFixed(2), '給油量'); found.push('liters'); }
        if (found.length) {
          touched.length = 0;
          touched.push(...found);
          if (found.length === 2) {
            recalc();
            const calc = ['cost', 'unitPrice', 'liters'].find(k => !found.includes(k));
            fields[calc].classList.add('ocr-filled');
          }
        }
        if (got.fuelType) put(form.fuelType, got.fuelType, '油種');
        if (got.station) put(form.station, got.station, 'スタンド');
        if (!filled.length) {
          say('うまく読み取れませんでした。明るいところでレシートをまっすぐ撮り直すか、手で入れてください。');
        } else {
          say(`読み取った項目：${filled.join('・')}（黄色の欄）。違っていたら直してください。${got.costMismatch ? '金額と「単価×給油量」が合わないので、特によく確かめてください。' : ''}走行距離はメーターの数字を入れてください。`);
        }
      } catch (err) {
        console.error(err);
        say('読み取りに失敗しました。初めて使うときは電波のあるところで試してください。');
      } finally {
        btn.classList.remove('busy');
      }
    });
    form.addEventListener('input', e => e.target.classList.remove('ocr-filled'));

    form.addEventListener('submit', async e => {
      e.preventDefault();
      const f = new FormData(form);
      const odometer = num(f.get('odometer'));
      const liters = num(f.get('liters'));
      if (odometer == null || liters == null || liters <= 0) {
        toast('走行距離と給油量（または金額と単価）を入れてください');
        return;
      }
      const record = {
        id: rec?.id || DB.uid(),
        vehicleId: state.vehicle.id,
        type: 'fuel',
        date: f.get('date'),
        odometer,
        liters,
        unitPrice: num(f.get('unitPrice')),
        cost: num(f.get('cost')),
        fullTank: f.get('fullTank') === 'on',
        fuelType: f.get('fuelType'),
        station: f.get('station').trim(),
        memo: f.get('memo').trim(),
        createdAt: rec?.createdAt || Date.now(),
        updatedAt: Date.now(),
      };
      await DB.put('records', record);
      await load();
      closeSheet();
      render();
      const e2 = computeEconomy().byId[record.id];
      toast(e2 ? `保存しました（燃費 ${e2.exact ? '' : '約'}${fmt1(e2.kmpl)} km/L）` : '保存しました');
    });
  });
}

function resizeImage(file, max) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = reject;
    img.src = url;
  });
}

/* ---------- バックアップ ---------- */
async function exportBackup() {
  const data = {
    app: 'car-viewer',
    version: 1,
    exportedAt: new Date().toISOString(),
    vehicles: await DB.getAll('vehicles'),
    records: await DB.getAll('records'),
    meta: await DB.getAll('meta'),
  };
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const name = `car-viewer-backup-${todayStr()}.json`;
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// 読み込むファイルの中身を確かめて、表示で壊れない形にそろえる。おかしなところがあれば理由を投げる
const NUM_KEYS = ['odometer', 'liters', 'unitPrice', 'cost', 'nextOdometer', 'durationMonths', 'initialKm', 'treadDepth', 'tankCapacity', 'purchaseOdometer', 'createdAt', 'updatedAt'];
const STR_LIST_KEYS = ['shampoos', 'preps', 'coatings'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PHOTO_RE = /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/;
function cleanItem(o, what) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error(`${what}の形式が違います`);
  if (typeof o.id !== 'string' || !o.id) throw new Error(`${what}に id がありません`);
  const x = {};
  for (const [k, v] of Object.entries(o)) {
    if (k === '__proto__') continue;
    if (NUM_KEYS.includes(k)) x[k] = num(v);
    else if (STR_LIST_KEYS.includes(k)) x[k] = Array.isArray(v) ? v.filter(s => typeof s === 'string') : [];
    else if (k === 'photo') x[k] = typeof v === 'string' && PHOTO_RE.test(v) ? v : null;
    else if (k === 'positions') {
      x[k] = {};
      for (const [no, pos] of Object.entries(v || {})) if (['1', '2', '3', '4'].includes(no) && POS.includes(pos)) x[k][no] = pos;
    } else if (k === 'wipers') {
      x[k] = Object.fromEntries(WIPER_POSITIONS.map(w => [w.key, typeof v?.[w.key] === 'string' ? v[w.key] : '']));
    } else if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) x[k] = v;
  }
  return x;
}
function cleanBackup(data) {
  if (!data || data.app !== 'car-viewer' || !Array.isArray(data.records)) throw new Error('Car Viewer のバックアップではありません');
  const vehicles = (Array.isArray(data.vehicles) ? data.vehicles : []).map(v => {
    const x = cleanItem(v, '車');
    if (typeof x.name !== 'string' || !x.name) x.name = '名前なし';
    return x;
  });
  const ids = new Set(vehicles.map(v => v.id));
  const records = data.records.map(r => {
    const x = cleanItem(r, '記録');
    if (typeof x.date !== 'string' || !DATE_RE.test(x.date)) throw new Error('日付のない記録があります');
    if (!ids.has(x.vehicleId)) throw new Error('車が見つからない記録があります');
    if (typeof x.type !== 'string' || !RECORD_TYPES[x.type]) throw new Error('種類のわからない記録があります');
    if (x.type === 'tire' && x.category === '購入' && !SEASONS[x.season]) x.season = 'summer';
    return x;
  });
  const rawMeta = Array.isArray(data.meta) ? data.meta : [];
  const meta = rawMeta
    .filter(m => m && typeof m.key === 'string' && m.key === 'currentVehicleId' && (m.value === null || typeof m.value === 'string'))
    .map(m => ({ key: m.key, value: m.value }));
  const chems = rawMeta.find(m => m && m.key === 'chemicals');
  if (chems) meta.push({ key: 'chemicals', value: cleanChemicals(chems.value) });
  return { vehicles, records, meta };
}

async function importBackup(file) {
  try {
    const clean = cleanBackup(JSON.parse(await file.text()));
    const chemCount = clean.meta.find(m => m.key === 'chemicals')?.value.length || 0;
    if (!confirm(`車 ${clean.vehicles.length} 台・記録 ${clean.records.length} 件${chemCount ? `・洗車マニュアル ${chemCount} 件` : ''}を読み込みます。今のデータは置き換わります。よろしいですか？`)) return;
    await DB.replaceAll(clean);
    await load();
    render();
    toast('バックアップから戻しました');
  } catch (e) {
    toast('読み込めませんでした（今のデータはそのままです）：' + e.message);
  }
}

/* ---------- イベント ---------- */
document.addEventListener('click', async e => {
  const tab = e.target.closest('.tab');
  if (tab) { state.tab = tab.dataset.tab; render(); window.scrollTo(0, 0); return; }

  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  if (action === 'close') closeSheet();
  else if (action === 'edit-vehicle') {
    if (!state.vehicle) openVehicleForm();
    else openVehicleForm(state.vehicles.find(v => v.id === el.dataset.id) || state.vehicle);
  }
  else if (action === 'new-vehicle') { closeSheetNow(); openVehicleForm(); }
  else if (action === 'new-record') {
    const type = el.dataset.type;
    if (type === 'fuel') openFuelForm();
    else if (type === 'tire') { closeSheet(); state.tab = 'tires'; render(); window.scrollTo(0, 0); }
    else if (type === 'wash') { state.tab = 'wash'; render(); window.scrollTo(0, 0); openWashForm(); }
    else openRecordForm(type);
  }
  else if (action === 'wash-new') openWashForm();
  else if (action === 'wash-view') { state.washView = el.dataset.view; render(); }
  else if (action === 'chem-filter') { state.chemFilter = el.dataset.kind; render(); }
  else if (action === 'chem-new') openChemicalForm(null, CHEM_KINDS.some(k => k.key === state.chemFilter) ? state.chemFilter : undefined);
  else if (action === 'chem-open') openChemicalDetail(el.dataset.id);
  else if (action === 'chem-edit') openChemicalForm(state.chemicals.find(c => c.id === el.dataset.id));
  else if (action === 'chem-delete') deleteChemical(el.dataset.id);
  else if (action === 'calc-water') setDilutionCalc({ water: el.dataset.water }, true);
  else if (action === 'calc-preset') setDilutionCalc({ dilution: el.dataset.dil }, true);
  else if (action === 'calc-from-chem') { closeSheet(); state.washView = 'calc'; setDilutionCalc({ dilution: el.dataset.dil }, true); window.scrollTo(0, 0); }
  else if (action === 'tire-set-new') openTireSetForm();
  else if (action === 'tire-swap') openTireSwapForm(el.dataset.id);
  else if (action === 'filter') { state.filter = el.dataset.type; render(); }
  else if (action === 'stats-period') { state.statsPeriod = el.dataset.period; render(); }
  else if (action === 'pick-vehicle') openVehiclePicker();
  else if (action === 'select-vehicle') { closeSheet(); await switchVehicle(el.dataset.id); }
  else if (action === 'delete-vehicle') deleteVehicle(el.dataset.id);
  else if (action === 'edit-record') {
    const r = state.records.find(x => x.id === el.dataset.id);
    if (r?.type === 'fuel') openFuelForm(r);
    else if (r?.type === 'tire') openTireRecord(r);
    else if (r?.type === 'wash') openWashForm(r);
    else if (r) openRecordForm(r.type, r);
  } else if (action === 'delete-record') {
    // タイヤセットを消すときは、そのセットの履き替え・点検の記録も一緒に消す
    const related = state.records.filter(x => x.setId && x.setId === el.dataset.id);
    if (!confirm(related.length ? `このタイヤセットと、履き替え・点検の記録 ${related.length} 件を削除しますか？` : 'この記録を削除しますか？')) return;
    for (const x of related) await DB.delete('records', x.id);
    await DB.delete('records', el.dataset.id);
    await load();
    closeSheet();
    render();
    toast('削除しました');
  } else if (action === 'export') exportBackup();
});

document.addEventListener('change', e => {
  if (e.target.matches('[data-action="import"]') && e.target.files[0]) {
    importBackup(e.target.files[0]);
    e.target.value = '';
  }
});

$('#fab').addEventListener('click', () => {
  if (!state.vehicle) openVehicleForm();
  else openTypePicker();
});
$('#sheet-backdrop').addEventListener('click', closeSheet);
$('#vehicle-switch').addEventListener('click', openVehiclePicker);

/* ---------- 起動 ---------- */
(async () => {
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  await load();
  render();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
      // アプリに戻ってきたときにも新しい版があるか確かめる
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
    }).catch(() => {});
    // 新しい版に切り替わったら一度だけ読み込み直す（入力中のシートがあるときは次に開いたときに）
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloaded || !$('#sheet').hidden) return;
      reloaded = true;
      location.reload();
    });
  }
})();
