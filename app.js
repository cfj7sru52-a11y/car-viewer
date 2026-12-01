'use strict';

/* ---------- 定数と小さな道具 ---------- */
const FUEL_TYPES = ['レギュラー', 'ハイオク', '軽油'];
const RECORD_TYPES = {
  fuel: { label: '給油', icon: '⛽' },
};

const $ = (sel, root = document) => root.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => (v === '' || v === null || v === undefined || isNaN(Number(v))) ? null : Number(v);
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
  vehicle: null,
  records: [],
};

async function load() {
  const vehicles = await DB.getAll('vehicles');
  const currentId = await DB.getMeta('currentVehicleId', null);
  state.vehicle = vehicles.find(v => v.id === currentId) || vehicles[0] || null;
  state.records = state.vehicle ? await DB.recordsFor(state.vehicle.id) : [];
}

/* ---------- 計算 ---------- */
// 走行距離の昇順（同じなら日付順）に並べた給油記録
function fuelSorted() {
  return state.records
    .filter(r => r.type === 'fuel')
    .slice()
    .sort((a, b) => (a.odometer - b.odometer) || a.date.localeCompare(b.date));
}

// 満タン法：満タン給油から次の満タン給油までの距離 ÷ その間の給油量合計
function computeEconomy() {
  const list = fuelSorted();
  const byId = {};
  let lastFull = null;
  let litersSince = 0;
  let totalDist = 0;
  let totalLiters = 0;
  for (const r of list) {
    if (lastFull) litersSince += r.liters || 0;
    if (r.fullTank) {
      if (lastFull && litersSince > 0 && r.odometer > lastFull.odometer) {
        const dist = r.odometer - lastFull.odometer;
        byId[r.id] = { kmpl: dist / litersSince, dist, liters: litersSince, date: r.date };
        totalDist += dist;
        totalLiters += litersSince;
      }
      lastFull = r;
      litersSince = 0;
    }
  }
  const points = list.filter(r => byId[r.id]).map(r => ({ date: r.date, ...byId[r.id] }));
  const latest = points.length ? points[points.length - 1].kmpl : null;
  const avg = totalLiters > 0 ? totalDist / totalLiters : null;
  return { byId, points, latest, avg };
}

function currentOdometer() {
  const fromRecords = state.records.reduce((m, r) => Math.max(m, r.odometer || 0), 0);
  return Math.max(fromRecords, state.vehicle?.purchaseOdometer || 0) || null;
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
const TITLES = { home: 'ホーム', records: '記録', stats: '集計', settings: '設定' };

function render() {
  $('#page-title').textContent = TITLES[state.tab];
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === state.tab));
  $('#fab').hidden = state.tab === 'settings';
  const view = $('#view');
  if (!state.vehicle) {
    view.innerHTML = renderWelcome();
    return;
  }
  view.innerHTML = ({ home: renderHome, records: renderRecords, stats: renderStats, settings: renderSettings })[state.tab]();
}

function renderWelcome() {
  return `
    <div class="card welcome">
      <div class="welcome-icon">🚗</div>
      <h2>Car Viewer へようこそ</h2>
      <p>まず愛車を登録しましょう。登録したら、右下の「＋」から給油を記録できます。</p>
      <button class="btn primary" data-action="edit-vehicle">愛車を登録する</button>
    </div>
    <p class="note">記録はこのiPhoneの中だけに保存されます。Safariの共有ボタンから「ホーム画面に追加」して使うのがおすすめです。</p>`;
}

function renderHome() {
  const v = state.vehicle;
  const eco = computeEconomy();
  const odo = currentOdometer();
  const thisMonth = costByMonth()[monthKey(todayStr())] || 0;
  const recent = state.records.slice().sort(byDateDesc).slice(0, 3);
  return `
    <div class="card hero">
      ${v.photo ? `<img class="hero-photo" src="${v.photo}" alt="">` : `<div class="hero-photo placeholder">🚗</div>`}
      <div class="hero-text">
        <div class="hero-name">${esc(v.name)}</div>
        <div class="hero-sub">${esc([v.model, v.year && v.year + '年式', v.plate].filter(Boolean).join(' · '))}</div>
      </div>
    </div>

    <div class="stat-grid">
      <div class="stat"><div class="stat-label">走行距離</div><div class="stat-value">${odo ? Math.round(odo).toLocaleString('ja-JP') : '—'}<small> km</small></div></div>
      <div class="stat"><div class="stat-label">直近の燃費</div><div class="stat-value">${fmt1(eco.latest)}<small> km/L</small></div></div>
      <div class="stat"><div class="stat-label">平均燃費</div><div class="stat-value">${fmt1(eco.avg)}<small> km/L</small></div></div>
      <div class="stat"><div class="stat-label">今月の費用</div><div class="stat-value">${yen(thisMonth)}</div></div>
    </div>

    <h3 class="section-title">最近の記録</h3>
    ${recent.length ? `<div class="list">${recent.map(r => recordRow(r, eco)).join('')}</div>`
      : `<div class="empty">まだ記録がありません。右下の「＋」から給油を記録しましょう。</div>`}
    ${eco.points.length === 0 && state.records.length > 0 ? `<p class="note">燃費は「満タン」の給油が2回以上たまると表示されます。</p>` : ''}
  `;
}

const byDateDesc = (a, b) => b.date.localeCompare(a.date) || (b.odometer || 0) - (a.odometer || 0);

function recordRow(r, eco) {
  const t = RECORD_TYPES[r.type] || { label: r.type, icon: '•' };
  let title = t.label;
  const sub = [km(r.odometer)];
  if (r.type === 'fuel') {
    title = `給油 ${fmt1(r.liters)} L`;
    sub.push(r.fullTank ? '満タン' : '継ぎ足し');
    const e = eco.byId[r.id];
    if (e) sub.push(`${fmt1(e.kmpl)} km/L`);
  }
  return `
    <button class="row" data-action="edit-record" data-id="${r.id}">
      <span class="row-icon">${t.icon}</span>
      <span class="row-main">
        <span class="row-title">${esc(title)}</span>
        <span class="row-sub">${esc(dateJa(r.date))} · ${esc(sub.join(' · '))}</span>
      </span>
      <span class="row-amount">${yen(r.cost)}</span>
    </button>`;
}

function renderRecords() {
  if (!state.records.length) return `<div class="empty">まだ記録がありません。右下の「＋」から給油を記録しましょう。</div>`;
  const eco = computeEconomy();
  const sorted = state.records.slice().sort(byDateDesc);
  const groups = {};
  for (const r of sorted) (groups[monthKey(r.date)] ||= []).push(r);
  return Object.entries(groups).map(([k, rs]) => {
    const total = rs.reduce((s, r) => s + (r.cost || 0), 0);
    return `
      <div class="group-head"><span>${monthJa(k)}</span><span>${yen(total)}</span></div>
      <div class="list">${rs.map(r => recordRow(r, eco)).join('')}</div>`;
  }).join('');
}

function renderStats() {
  const eco = computeEconomy();
  const months = costByMonth();
  const fuel = fuelSorted();
  const totalLiters = fuel.reduce((s, r) => s + (r.liters || 0), 0);
  const totalCost = state.records.reduce((s, r) => s + (r.cost || 0), 0);
  const kmpls = eco.points.map(p => p.kmpl);
  const monthKeys = lastMonths(6);
  const maxMonth = Math.max(1, ...monthKeys.map(k => months[k] || 0));

  return `
    <div class="stat-grid">
      <div class="stat"><div class="stat-label">平均燃費</div><div class="stat-value">${fmt1(eco.avg)}<small> km/L</small></div></div>
      <div class="stat"><div class="stat-label">最高 / 最低</div><div class="stat-value small">${kmpls.length ? `${fmt1(Math.max(...kmpls))} / ${fmt1(Math.min(...kmpls))}` : '—'}<small> km/L</small></div></div>
      <div class="stat"><div class="stat-label">給油量の合計</div><div class="stat-value">${Math.round(totalLiters).toLocaleString('ja-JP')}<small> L</small></div></div>
      <div class="stat"><div class="stat-label">費用の合計</div><div class="stat-value">${yen(totalCost)}</div></div>
    </div>

    <h3 class="section-title">燃費の推移</h3>
    <div class="card chart-card">
      ${eco.points.length >= 2 ? economyChart(eco.points)
        : `<div class="empty inline">満タン給油が3回以上たまるとグラフが表示されます。</div>`}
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
    <div class="chart-caption">単位：km/L（満タン給油ごと）</div>`;
}

function renderSettings() {
  const v = state.vehicle;
  return `
    <h3 class="section-title">愛車</h3>
    <div class="list">
      <button class="row" data-action="edit-vehicle">
        <span class="row-icon">🚗</span>
        <span class="row-main"><span class="row-title">${esc(v.name)}</span><span class="row-sub">車両情報を編集</span></span>
        <span class="chev">›</span>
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
    <p class="note center">Car Viewer v0.1</p>`;
}

/* ---------- シート（入力画面） ---------- */
function openSheet(html, onMount) {
  const sheet = $('#sheet');
  sheet.innerHTML = html;
  sheet.hidden = false;
  $('#sheet-backdrop').hidden = false;
  requestAnimationFrame(() => { sheet.classList.add('open'); $('#sheet-backdrop').classList.add('open'); });
  onMount && onMount(sheet);
}

function closeSheet() {
  const sheet = $('#sheet');
  sheet.classList.remove('open');
  $('#sheet-backdrop').classList.remove('open');
  setTimeout(() => { sheet.hidden = true; $('#sheet-backdrop').hidden = true; sheet.innerHTML = ''; }, 220);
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

function openVehicleForm() {
  const v = state.vehicle || {};
  openSheet(`
    ${sheetHeader(state.vehicle ? '車両情報' : '愛車を登録')}
    <form id="sheet-form" class="form" autocomplete="off">
      <div class="photo-pick">
        <img id="photo-preview" ${v.photo ? `src="${v.photo}"` : 'hidden'} alt="">
        <label class="btn">写真を選ぶ<input type="file" accept="image/*" id="photo-input" hidden></label>
      </div>
      <label class="field"><span>名前（必須）</span><input name="name" required value="${esc(v.name)}" placeholder="例：マイカー"></label>
      <label class="field"><span>車種・型式</span><input name="model" value="${esc(v.model)}" placeholder="例：プリウス ZVW50"></label>
      <div class="field-row">
        <label class="field"><span>年式</span><input name="year" inputmode="numeric" value="${esc(v.year)}" placeholder="2020"></label>
        <label class="field"><span>ナンバー</span><input name="plate" value="${esc(v.plate)}" placeholder="品川 300 あ 12-34"></label>
      </div>
      <div class="field-row">
        <label class="field"><span>購入日</span><input name="purchaseDate" type="date" value="${esc(v.purchaseDate)}"></label>
        <label class="field"><span>購入時の距離（km）</span><input name="purchaseOdometer" inputmode="numeric" value="${esc(v.purchaseOdometer)}"></label>
      </div>
      <div class="field-row">
        <label class="field"><span>タンク容量（L）</span><input name="tankCapacity" inputmode="decimal" value="${esc(v.tankCapacity)}"></label>
        <label class="field"><span>いつもの油種</span><select name="fuelType">${FUEL_TYPES.map(f => `<option ${f === (v.fuelType || 'レギュラー') ? 'selected' : ''}>${f}</option>`).join('')}</select></label>
      </div>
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
        purchaseOdometer: num(f.get('purchaseOdometer')),
        tankCapacity: num(f.get('tankCapacity')),
        fuelType: f.get('fuelType'),
        photo,
        createdAt: v.createdAt || Date.now(),
      };
      if (!vehicle.name) return;
      await DB.put('vehicles', vehicle);
      await DB.setMeta('currentVehicleId', vehicle.id);
      await load();
      closeSheet();
      render();
      toast('保存しました');
    });
  });
}

function openFuelForm(rec) {
  const isNew = !rec;
  const lastFuel = fuelSorted().slice(-1)[0];
  const r = rec || {
    date: todayStr(),
    odometer: null,
    liters: null,
    unitPrice: lastFuel?.unitPrice ?? null,
    cost: null,
    fullTank: true,
    fuelType: state.vehicle.fuelType || 'レギュラー',
    station: lastFuel?.station || '',
    memo: '',
  };
  const odoHint = currentOdometer();
  openSheet(`
    ${sheetHeader(isNew ? '給油を記録' : '給油記録')}
    <form id="sheet-form" class="form" autocomplete="off">
      <div class="field-row">
        <label class="field"><span>日付</span><input name="date" type="date" required value="${esc(r.date)}"></label>
        <label class="field"><span>走行距離（km）</span><input name="odometer" inputmode="numeric" required value="${esc(r.odometer ?? '')}" placeholder="${odoHint ? Math.round(odoHint) : ''}"></label>
      </div>
      <div class="field-row three">
        <label class="field"><span>給油量（L）</span><input name="liters" inputmode="decimal" required value="${esc(r.liters ?? '')}"></label>
        <label class="field"><span>単価（円/L）</span><input name="unitPrice" inputmode="decimal" value="${esc(r.unitPrice ?? '')}"></label>
        <label class="field"><span>金額（円）</span><input name="cost" inputmode="numeric" value="${esc(r.cost ?? '')}"></label>
      </div>
      <p class="hint" id="calc-hint">単価か金額のどちらかを入れると、もう一方を自動で計算します。</p>
      <label class="switch-row"><span>満タン</span><input type="checkbox" name="fullTank" ${r.fullTank ? 'checked' : ''}><span class="switch"></span></label>
      <p class="hint">燃費は満タン給油から次の満タン給油までで計算します。継ぎ足しの分も合計に入ります。</p>
      <div class="field-row">
        <label class="field"><span>油種</span><select name="fuelType">${FUEL_TYPES.map(f => `<option ${f === r.fuelType ? 'selected' : ''}>${f}</option>`).join('')}</select></label>
        <label class="field"><span>スタンド</span><input name="station" value="${esc(r.station)}" placeholder="例：ENEOS ○○店"></label>
      </div>
      <label class="field"><span>メモ</span><textarea name="memo" rows="2">${esc(r.memo)}</textarea></label>
      ${isNew ? '' : `<button type="button" class="btn danger" data-action="delete-record" data-id="${rec.id}">この記録を削除</button>`}
    </form>`, sheet => {
    const form = $('#sheet-form', sheet);
    const L = form.liters, U = form.unitPrice, C = form.cost;
    // 最後に手で入れたほうを優先して、もう一方を計算する
    let lastEdited = r.cost != null && r.unitPrice == null ? 'cost' : 'unitPrice';
    const recalc = () => {
      const l = num(L.value), u = num(U.value), c = num(C.value);
      if (!l) return;
      if (lastEdited === 'unitPrice' && u != null) C.value = Math.round(l * u);
      else if (lastEdited === 'cost' && c != null) U.value = (c / l).toFixed(1);
    };
    U.addEventListener('input', () => { lastEdited = 'unitPrice'; recalc(); });
    C.addEventListener('input', () => { lastEdited = 'cost'; recalc(); });
    L.addEventListener('input', recalc);

    form.addEventListener('submit', async e => {
      e.preventDefault();
      const f = new FormData(form);
      const odometer = num(f.get('odometer'));
      const liters = num(f.get('liters'));
      if (odometer == null || liters == null || liters <= 0) {
        toast('走行距離と給油量を入れてください');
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
      toast(e2 ? `保存しました（燃費 ${fmt1(e2.kmpl)} km/L）` : '保存しました');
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

async function importBackup(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'car-viewer' || !Array.isArray(data.records)) throw new Error('形式が違います');
    if (!confirm(`記録 ${data.records.length} 件を読み込みます。今のデータは置き換わります。よろしいですか？`)) return;
    for (const r of await DB.getAll('records')) await DB.delete('records', r.id);
    for (const v of await DB.getAll('vehicles')) await DB.delete('vehicles', v.id);
    for (const v of data.vehicles || []) await DB.put('vehicles', v);
    for (const r of data.records) await DB.put('records', r);
    for (const m of data.meta || []) await DB.put('meta', m);
    await load();
    render();
    toast('バックアップから戻しました');
  } catch (e) {
    toast('読み込めませんでした：' + e.message);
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
  else if (action === 'edit-vehicle') openVehicleForm();
  else if (action === 'edit-record') {
    const r = state.records.find(x => x.id === el.dataset.id);
    if (r?.type === 'fuel') openFuelForm(r);
  } else if (action === 'delete-record') {
    if (!confirm('この記録を削除しますか？')) return;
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
  else openFuelForm();
});
$('#sheet-backdrop').addEventListener('click', closeSheet);

/* ---------- 起動 ---------- */
(async () => {
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  await load();
  render();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
