'use strict';
/*
 * タイヤ専用ページ
 *
 * データはすべて records（type: 'tire'）に入れる。
 * - category '購入'    … タイヤセット1組（夏タイヤ／スタッドレス）。この記録の id がセットの id
 *                         season, brand, size, directional（方向性タイヤ）, retired
 * - category '履き替え' … そのセットを車に付けた記録。setId と positions（タイヤ番号→位置）
 *                         同じセットを付け直せばローテーションだけの記録になる
 * - category '点検'    … 溝の深さなど。setId, treadDepth
 * タイヤ番号 1〜4 は、初めて付けたときの 左前・右前・左後・右後。
 */

const POS = ['FL', 'FR', 'RL', 'RR'];
const POS_LABEL = { FL: '左前', FR: '右前', RL: '左後', RR: '右後' };
const SEASONS = {
  summer: { label: '夏タイヤ', short: '夏', years: 5, km: 40000, treadWarn: 4.0, treadNew: 8.0 },
  winter: { label: 'スタッドレス', short: '冬', years: 4, km: 25000, treadWarn: 5.0, treadNew: 10.0 },
};
// ローテーション方式：今の位置 → 次の位置
const PATTERNS = {
  swap: { label: '前後のみ入れ替え（方向性タイヤ）', map: { FL: 'RL', RL: 'FL', FR: 'RR', RR: 'FR' } },
  ff: { label: '前後左右の入れ替え・FF車（前輪は後ろへまっすぐ、後輪は前へ左右を替えて）', map: { FL: 'RL', FR: 'RR', RL: 'FR', RR: 'FL' } },
  rear: { label: '前後左右の入れ替え・4WD/FR車（後輪は前へまっすぐ、前輪は後ろへ左右を替えて）', map: { RL: 'FL', RR: 'FR', FL: 'RR', FR: 'RL' } },
};
// 方向性タイヤは回転方向が決まっているので左右を替えられない。
// それ以外は車の駆動方式に合わせた標準的な前後左右の入れ替え（駆動輪側をまっすぐ移す）
const patternOf = set => {
  if (set.directional) return 'swap';
  const v = state.vehicles.find(x => x.id === set.vehicleId) || state.vehicle;
  return (v?.drive || 'FF') === 'FF' ? 'ff' : 'rear';
};
const INITIAL_POSITIONS = { 1: 'FL', 2: 'FR', 3: 'RL', 4: 'RR' };

const tireRecs = () => state.records.filter(r => r.type === 'tire');
const tireSets = () => tireRecs().filter(r => r.category === '購入')
  .sort((a, b) => (!!a.retired - !!b.retired) || a.season.localeCompare(b.season) || b.date.localeCompare(a.date));
const setName = s => `${SEASONS[s.season]?.label || 'タイヤ'}${s.brand ? ' ' + s.brand : ''}`;
const byOdo = (a, b) => ((a.odometer ?? 0) - (b.odometer ?? 0)) || a.date.localeCompare(b.date) || (a.createdAt || 0) - (b.createdAt || 0);

function mountEvents() {
  return tireRecs().filter(r => r.category === '履き替え' && r.setId).sort(byOdo);
}

function mountedSetId() {
  const ev = mountEvents();
  return ev.length ? ev[ev.length - 1].setId : null;
}

// そのセットの最後の装着位置（except の記録は除く）。一度も付けていなければ null
function lastPositions(setId, except) {
  const ev = mountEvents().filter(e => e.setId === setId && e.id !== except?.id && (!except || byOdo(e, except) < 0));
  return ev.length ? ev[ev.length - 1].positions : null;
}

function rotate(positions, pattern) {
  const map = PATTERNS[pattern]?.map;
  if (!map) return { ...positions };
  const out = {};
  for (const [no, pos] of Object.entries(positions)) out[no] = map[pos];
  return out;
}

function nextPositions(set, except) {
  const last = lastPositions(set.id, except);
  return last ? rotate(last, patternOf(set)) : { ...INITIAL_POSITIONS };
}

// 購入後にこのセットを付けて走った距離（付けていた区間だけを合計）
function setDistance(setId) {
  const ev = mountEvents();
  const now = currentOdometer();
  let total = 0;
  for (let i = 0; i < ev.length; i++) {
    if (ev[i].setId !== setId || ev[i].odometer == null) continue;
    const end = i + 1 < ev.length ? ev[i + 1].odometer : now;
    if (end != null && end > ev[i].odometer) total += end - ev[i].odometer;
  }
  const set = state.records.find(r => r.id === setId);
  return total + (set?.initialKm || 0);
}

function latestCheck(setId) {
  return tireRecs().filter(r => r.category === '点検' && r.setId === setId && r.treadDepth != null)
    .sort((a, b) => b.date.localeCompare(a.date))[0] || null;
}

function ageText(dateStr) {
  const [y, m] = dateStr.split('-').map(Number);
  const n = new Date();
  let months = (n.getFullYear() - y) * 12 + (n.getMonth() + 1 - m);
  if (months < 0) months = 0;
  const yy = Math.floor(months / 12), mm = months % 12;
  return yy ? `${yy}年${mm ? mm + 'か月' : ''}` : `${mm}か月`;
}
const ageYears = dateStr => Math.max(0, -daysUntil(dateStr) / 365.25);

// 買い替えの目安。ratio が 1 を超えたら目安を過ぎている
function wearStatus(set) {
  const s = SEASONS[set.season] || SEASONS.summer;
  const years = ageYears(set.date);
  const dist = setDistance(set.id);
  const check = latestCheck(set.id);
  const items = [
    { label: '使用年数', value: ageText(set.date), ratio: years / s.years, limit: `${s.years}年` },
    { label: '購入後の走行', value: km(dist), ratio: dist / s.km, limit: `${s.km.toLocaleString('ja-JP')} km` },
  ];
  if (check) {
    const used = (s.treadNew - check.treadDepth) / (s.treadNew - s.treadWarn);
    items.push({ label: '溝の深さ', value: `${check.treadDepth} mm`, ratio: Math.max(0, used), limit: `${s.treadWarn} mm`, sub: `${check.date.replaceAll('-', '/')} 点検` });
  }
  const worst = Math.max(...items.map(i => i.ratio));
  return { items, worst, dist };
}

// ホームの「これからの予定」に足すタイヤの買い替え目安（目安の9割を超えたもの）
function tireAlerts() {
  const out = [];
  for (const set of tireSets().filter(s => !s.retired)) {
    const w = wearStatus(set);
    if (w.worst < 0.9) continue;
    const top = w.items.reduce((a, b) => (b.ratio > a.ratio ? b : a));
    out.push({
      id: set.id, title: `${setName(set)}の買い替え`, note: '目安',
      overdue: w.worst >= 1, soon: w.worst < 1,
      text: `${top.label} ${top.value}`,
    });
  }
  return out;
}

/* ---------- 真上から見た車の図 ---------- */
function carSvg(positions, season, caption) {
  const color = season === 'winter' ? 'var(--winter)' : 'var(--summer)';
  const at = {};
  for (const [no, pos] of Object.entries(positions || {})) at[pos] = no;
  const box = { FL: [6, 34], FR: [94, 34], RL: [6, 118], RR: [94, 118] };
  const tires = POS.map(p => {
    const [x, y] = box[p];
    const no = at[p];
    return `<g>
      <rect x="${x}" y="${y}" width="20" height="40" rx="5" class="tire-rect"/>
      ${no ? `<circle cx="${x + 10}" cy="${y + 20}" r="9" fill="${color}"/>
      <text x="${x + 10}" y="${y + 24.5}" class="tire-no">${no}</text>` : ''}
    </g>`;
  }).join('');
  return `<figure class="car-fig">
    <svg viewBox="0 0 120 190" class="car-svg" role="img" aria-label="${esc(caption)}：${POS.map(p => `${POS_LABEL[p]}に${at[p] || '−'}番`).join('、')}">
      <text x="60" y="10" class="car-front">前</text>
      <rect x="22" y="16" width="76" height="164" rx="26" class="car-body"/>
      <path d="M32 52 Q60 40 88 52 L84 72 Q60 64 36 72 Z" class="car-glass"/>
      <path d="M36 140 Q60 134 84 140 L88 156 Q60 164 32 156 Z" class="car-glass"/>
      <text x="60" y="108" class="car-side">左　　右</text>
      ${tires}
    </svg>
    <figcaption>${esc(caption)}</figcaption>
  </figure>`;
}

function moveList(from, to) {
  return Object.keys(to).sort().map(no =>
    `<li><span class="tire-badge">${no}</span>${from ? `${POS_LABEL[from[no]]} → ` : ''}<b>${POS_LABEL[to[no]]}</b></li>`).join('');
}

function diagramPair(set, mounted) {
  const last = lastPositions(set.id);
  const next = nextPositions(set);
  const pattern = PATTERNS[patternOf(set)];
  if (!last) {
    return `<div class="diagram-pair single">${carSvg(next, set.season, '次に付ける位置')}</div>
      <p class="note">まだ付けた記録がありません。最初はタイヤに1〜4の印を付け、図の位置に付けてください。</p>`;
  }
  return `<div class="diagram-pair">
      ${carSvg(last, set.season, mounted ? '今の位置' : '前回の位置')}
      <div class="pair-arrow">→</div>
      ${carSvg(next, set.season, '次回の位置')}
    </div>
    <ul class="move-list">${moveList(last, next)}</ul>
    <p class="note">ローテーション：${esc(pattern.label)}</p>`;
}

/* ---------- ページ ---------- */
function renderTires() {
  const sets = tireSets();
  const active = sets.filter(s => !s.retired);
  const retired = sets.filter(s => s.retired);
  const mountedId = mountedSetId();
  if (!sets.length) {
    return `<div class="card welcome">
      <div class="welcome-icon">🛞</div>
      <h2>タイヤを登録しましょう</h2>
      <p>夏タイヤとスタッドレスをそれぞれ登録すると、履き替えのたびにローテーションの位置と、買い替えの目安がわかります。</p>
      <button class="btn primary" data-action="tire-set-new">タイヤセットを登録</button>
    </div>`;
  }
  const cards = active.map(set => {
    const mounted = set.id === mountedId;
    const w = wearStatus(set);
    return `<div class="card tire-card ${set.season}">
      <div class="tire-head">
        <span class="season ${set.season}">${SEASONS[set.season].short}</span>
        <div class="tire-title">
          <div class="row-title">${esc(setName(set))}</div>
          <div class="row-sub">${esc([set.size, set.directional && '方向性', `${dateJa(set.date)}購入`].filter(Boolean).join(' · '))}</div>
        </div>
        <span class="status ${mounted ? 'on' : ''}">${mounted ? '装着中' : '保管中'}</span>
      </div>
      ${diagramPair(set, mounted)}
      <div class="wear">
        ${w.items.map(i => {
          const cls = i.ratio >= 1 ? 'over' : i.ratio >= 0.9 ? 'soon' : '';
          return `<div class="wear-row">
            <span class="wear-label">${esc(i.label)}</span>
            <span class="wear-value">${esc(i.value)}</span>
            <span class="bar-track"><span class="bar-fill ${cls}" style="width:${Math.min(100, i.ratio * 100).toFixed(1)}%"></span></span>
            <span class="wear-limit">目安 ${esc(i.limit)}</span>
          </div>`;
        }).join('')}
      </div>
      ${setHistory(set)}
      <div class="btn-row">
        <button class="btn ${mounted ? '' : 'primary'}" data-action="tire-swap" data-id="${set.id}">${mounted ? 'ローテーションだけ記録' : 'このタイヤに履き替え'}</button>
        <button class="btn" data-action="tire-check" data-id="${set.id}">溝を記録</button>
        <button class="btn" data-action="edit-record" data-id="${set.id}">編集</button>
      </div>
    </div>`;
  }).join('');

  const others = tireRecs().filter(r => !tireSetOf(r)).sort(byDateDesc);
  const eco = computeEconomy();
  return `
    ${cards}
    <button class="btn wide" data-action="tire-set-new">＋ タイヤセットを追加</button>
    <p class="note">買い替えの目安は一般的な値です（夏タイヤ：5年・40,000km・溝4mm、スタッドレス：4年・25,000km・溝5mm）。走行距離は、そのタイヤを付けていた間だけを数えます。</p>
    ${retired.length ? `<h3 class="section-title">使い終わったタイヤ</h3>
      <div class="list">${retired.map(s => `<button class="row" data-action="edit-record" data-id="${s.id}">
        ${tireIcon(s)}
        <span class="row-main"><span class="row-title">${esc(setName(s))}</span><span class="row-sub">${esc(`${dateJa(s.date)}購入 · ${km(setDistance(s.id))} 走行`)}</span></span>
      </button>`).join('')}</div>` : ''}
    ${others.length ? `<h3 class="section-title">セットに入っていないタイヤの記録</h3>
      <div class="list">${others.map(r => recordRow(r, eco)).join('')}</div>` : ''}`;
}

// そのタイヤセットだけの記録（購入・履き替え・点検）
function setHistory(set) {
  const rs = tireRecs().filter(r => r.id === set.id || r.setId === set.id).sort(byDateDesc);
  const eco = computeEconomy();
  return `<details class="set-history">
    <summary>このタイヤの記録（${rs.length}件）</summary>
    <div class="list">${rs.map(r => recordRow(r, eco)).join('')}</div>
  </details>`;
}

/* ---------- フォーム ---------- */
function seasonChips(value) {
  return `<div class="chips">${Object.entries(SEASONS).map(([k, s]) =>
    `<label class="chip"><input type="radio" name="season" value="${k}" ${k === value ? 'checked' : ''}><span>${s.label}</span></label>`).join('')}</div>`;
}


async function saveAndClose(record, msg = '保存しました') {
  await DB.put('records', record);
  await load();
  closeSheet();
  render();
  toast(msg);
}

function openTireSetForm(rec) {
  const isNew = !rec;
  const sets = tireSets();
  const r = rec || {
    date: todayStr(),
    season: sets.some(s => s.season === 'summer' && !s.retired) ? 'winter' : 'summer',
    directional: false,
  };
  const odoHint = currentOdometer();
  openSheet(`
    ${sheetHeader(isNew ? 'タイヤセットを登録' : 'タイヤセット')}
    <form id="sheet-form" class="form" autocomplete="off">
      ${seasonChips(r.season)}
      <div class="field-row">
        <label class="field"><span>銘柄</span><input name="brand" value="${esc(r.brand)}" placeholder="例：ブリヂストン VRX3"></label>
        <label class="field"><span>サイズ</span><input name="size" value="${esc(r.size)}" placeholder="195/65R15"></label>
      </div>
      <div class="field-row">
        <label class="field"><span>購入日</span><input name="date" type="date" required value="${esc(r.date)}"></label>
        <label class="field"><span>購入時の走行距離（km）</span><input name="odometer" inputmode="numeric" value="${esc(r.odometer ?? '')}" placeholder="${odoHint ? Math.round(odoHint) : ''}"></label>
      </div>
      <div class="field-row">
        <label class="field"><span>金額（円）</span><input name="cost" inputmode="numeric" value="${esc(r.cost ?? '')}"></label>
        <label class="field"><span>記録前に走った距離（km）</span><input name="initialKm" inputmode="numeric" value="${esc(r.initialKm ?? '')}" placeholder="わからなければ空欄"></label>
      </div>
      <p class="hint">「記録前に走った距離」は、このアプリで記録を始める前に、このタイヤで走った距離です。購入後の走行距離に足されます。</p>
      <label class="switch-row"><span>方向性タイヤ</span><input type="checkbox" name="directional" ${r.directional ? 'checked' : ''}><span class="switch"></span></label>
      <p class="hint">タイヤの側面に回転方向の矢印（ROTATION）があるものです。オンなら前後だけ入れ替え、オフなら車の駆動方式（車両情報で設定）に合わせて前後左右を入れ替えます。</p>
      ${isNew ? `<label class="switch-row"><span>今このタイヤを付けている</span><input type="checkbox" name="mountedNow"><span class="switch"></span></label>
        <div id="mount-now" hidden>
          <label class="field"><span>今の走行距離（km）</span><input name="mountOdometer" inputmode="numeric" value="${odoHint ? Math.round(odoHint) : ''}"></label>
          <p class="hint">今日の時点で、1〜4番を左前・右前・左後・右後に付けているとして記録します。${mountedSetId() ? 'いま付いていることになっているタイヤは外したことになります。' : ''}</p>
        </div>`
      : `<label class="switch-row"><span>使い終わった（廃棄・売却）</span><input type="checkbox" name="retired" ${r.retired ? 'checked' : ''}><span class="switch"></span></label>`}
      <label class="field"><span>メモ</span><textarea name="memo" rows="2">${esc(r.memo)}</textarea></label>
      ${isNew ? '' : `<button type="button" class="btn danger" data-action="delete-record" data-id="${rec.id}">このタイヤセットを削除</button>`}
    </form>`, sheet => {
    const form = $('#sheet-form', sheet);
    if (isNew) form.mountedNow.addEventListener('change', () => { $('#mount-now', sheet).hidden = !form.mountedNow.checked; });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const f = new FormData(form);
      const record = {
        ...(rec || {}),
        initialKm: num(f.get('initialKm')),
        id: rec?.id || DB.uid(),
        vehicleId: state.vehicle.id,
        type: 'tire',
        category: '購入',
        season: f.get('season') || 'summer',
        brand: f.get('brand').trim(),
        size: f.get('size').trim(),
        date: f.get('date'),
        odometer: num(f.get('odometer')),
        cost: num(f.get('cost')),
        directional: f.get('directional') === 'on',
        retired: f.get('retired') === 'on',
        memo: f.get('memo').trim(),
        createdAt: rec?.createdAt || Date.now(),
        updatedAt: Date.now(),
      };
      if (isNew && f.get('mountedNow') === 'on') {
        // 「今付けている」は今日・今の走行距離で付けたことにする（購入日で記録すると、
        // もう一方のタイヤの履き替えより前に並び、装着中が正しく切り替わらないため）
        const odo = num(f.get('mountOdometer'));
        if (odo == null) { toast('今の走行距離を入れてください'); return; }
        const last = mountEvents().slice(-1)[0];
        if (last && last.odometer > odo) { toast(`今の走行距離は、前回の履き替え（${km(last.odometer)}）より大きくしてください`); return; }
        await DB.put('records', {
          id: DB.uid(), vehicleId: state.vehicle.id, type: 'tire', category: '履き替え',
          setId: record.id, date: todayStr(), odometer: odo, cost: null,
          positions: { ...INITIAL_POSITIONS }, rotated: false, memo: '',
          createdAt: Date.now() + 1, updatedAt: Date.now(),
        });
      }
      await saveAndClose(record);
    });
  });
}

function openTireSwapForm(setId, rec) {
  const sets = tireSets().filter(s => !s.retired || s.id === rec?.setId);
  const mountedId = mountedSetId();
  let chosen = rec?.setId || setId || (sets.find(s => s.id !== mountedId) || sets[0])?.id;
  const isNew = !rec;
  const odoHint = currentOdometer();
  openSheet(`
    ${sheetHeader(isNew ? 'タイヤの履き替え' : '履き替えの記録')}
    <form id="sheet-form" class="form" autocomplete="off">
      <div class="chips" role="radiogroup" aria-label="付けるタイヤ">
        ${sets.map(s => `<label class="chip"><input type="radio" name="setId" value="${s.id}" ${s.id === chosen ? 'checked' : ''}><span>${esc(setName(s))}${s.id === mountedId && isNew ? '（今付いている）' : ''}</span></label>`).join('')}
      </div>
      <div class="field-row">
        <label class="field"><span>日付</span><input name="date" type="date" required value="${esc(rec?.date || todayStr())}"></label>
        <label class="field"><span>走行距離（km）</span><input name="odometer" inputmode="numeric" required value="${esc(rec?.odometer ?? '')}" placeholder="${odoHint ? Math.round(odoHint) : ''}"></label>
      </div>
      <label class="switch-row"><span>ローテーションする</span><input type="checkbox" name="rotated" ${rec ? (rec.rotated ? 'checked' : '') : 'checked'}><span class="switch"></span></label>
      <div id="swap-preview"></div>
      <div class="field-row">
        <label class="field"><span>工賃（円）</span><input name="cost" inputmode="numeric" value="${esc(rec?.cost ?? '')}"></label>
        <label class="field"><span>店舗</span><input name="shop" value="${esc(rec?.shop)}" placeholder="自分で／○○店"></label>
      </div>
      <label class="field"><span>メモ</span><textarea name="memo" rows="2">${esc(rec?.memo)}</textarea></label>
      ${isNew ? '' : `<button type="button" class="btn danger" data-action="delete-record" data-id="${rec.id}">この記録を削除</button>`}
    </form>`, sheet => {
    const form = $('#sheet-form', sheet);
    let positions;
    const preview = () => {
      chosen = form.querySelector('[name=setId]:checked')?.value;
      const set = sets.find(s => s.id === chosen);
      if (!set) return;
      const last = lastPositions(set.id, rec);
      positions = !last ? { ...INITIAL_POSITIONS } : form.rotated.checked ? rotate(last, patternOf(set)) : { ...last };
      $('#swap-preview', sheet).innerHTML = `<div class="diagram-pair ${last ? '' : 'single'}">
          ${last ? carSvg(last, set.season, '前回の位置') + '<div class="pair-arrow">→</div>' : ''}
          ${carSvg(positions, set.season, '今回付ける位置')}
        </div>
        <ul class="move-list">${moveList(last, positions)}</ul>`;
    };
    form.addEventListener('change', preview);
    preview();
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const f = new FormData(form);
      const odometer = num(f.get('odometer'));
      if (!chosen) { toast('先にタイヤセットを登録してください'); return; }
      if (odometer == null) { toast('走行距離を入れてください'); return; }
      await saveAndClose({
        id: rec?.id || DB.uid(),
        vehicleId: state.vehicle.id,
        type: 'tire',
        category: '履き替え',
        setId: chosen,
        date: f.get('date'),
        odometer,
        cost: num(f.get('cost')),
        shop: f.get('shop').trim(),
        positions,
        rotated: f.get('rotated') === 'on',
        memo: f.get('memo').trim(),
        createdAt: rec?.createdAt || Date.now(),
        updatedAt: Date.now(),
      }, '履き替えを記録しました');
    });
  });
}

function openTireCheckForm(setId, rec) {
  const set = tireSets().find(s => s.id === (rec?.setId || setId));
  if (!set) return;
  const s = SEASONS[set.season];
  openSheet(`
    ${sheetHeader('溝の点検')}
    <form id="sheet-form" class="form" autocomplete="off">
      <p class="row-title">${esc(setName(set))}</p>
      <div class="field-row">
        <label class="field"><span>日付</span><input name="date" type="date" required value="${esc(rec?.date || todayStr())}"></label>
        <label class="field"><span>走行距離（km）（任意）</span><input name="odometer" inputmode="numeric" value="${esc(rec?.odometer ?? '')}"></label>
      </div>
      <label class="field"><span>いちばん浅い溝の深さ（mm）</span><input name="treadDepth" inputmode="decimal" required value="${esc(rec?.treadDepth ?? '')}"></label>
      <p class="hint">新品はおよそ${s.treadNew}mm。${set.season === 'winter' ? 'スタッドレスは溝が新品の半分になると（プラットフォームが出ると）冬用として使えません。' : '1.6mmでスリップサインが出て使用禁止です。4mmを切ったら交換を考えましょう。'}</p>
      <label class="field"><span>メモ</span><textarea name="memo" rows="2" placeholder="空気圧、ひび割れなど">${esc(rec?.memo)}</textarea></label>
      ${rec ? `<button type="button" class="btn danger" data-action="delete-record" data-id="${rec.id}">この記録を削除</button>` : ''}
    </form>`, sheet => {
    const form = $('#sheet-form', sheet);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const f = new FormData(form);
      const depth = num(f.get('treadDepth'));
      if (depth == null) { toast('溝の深さを入れてください'); return; }
      await saveAndClose({
        id: rec?.id || DB.uid(), vehicleId: state.vehicle.id, type: 'tire', category: '点検',
        setId: set.id, date: f.get('date'), odometer: num(f.get('odometer')), cost: null,
        treadDepth: depth, memo: f.get('memo').trim(),
        createdAt: rec?.createdAt || Date.now(), updatedAt: Date.now(),
      });
    });
  });
}

// タイヤの記録を開く（記録一覧から）
function openTireRecord(r) {
  if (r.category === '購入') openTireSetForm(r);
  else if (r.category === '履き替え' && r.setId) openTireSwapForm(r.setId, r);
  else if (r.category === '点検' && r.setId) openTireCheckForm(r.setId, r);
  else openRecordForm('tire', r); // 以前の形式の記録
}

function tireSetOf(r) {
  return r.category === '購入' ? r : r.setId ? state.records.find(x => x.id === r.setId) : null;
}

// 一覧の見出しは、どのタイヤ（夏／スタッドレス）の記録かが先頭でわかるようにする
function describeTire(r) {
  const set = tireSetOf(r);
  const name = set ? setName(set) : 'タイヤ';
  if (r.category === '購入') return { title: `${name} 購入`, extra: [r.size, r.directional && '方向性'] };
  if (r.category === '履き替え') return { title: `${name} に履き替え`, extra: [r.rotated && 'ローテーション', r.shop] };
  if (r.category === '点検') return { title: `${name} 点検`, extra: [`溝 ${r.treadDepth}mm`] };
  return null;
}

function tireIcon(r) {
  const set = tireSetOf(r);
  if (!set) return '<span class="row-icon">🛞</span>';
  return `<span class="row-icon season ${set.season}">${SEASONS[set.season]?.short || ''}</span>`;
}
