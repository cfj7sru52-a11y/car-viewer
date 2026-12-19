'use strict';
/*
 * 洗車タブ
 * 記録は records（type: 'wash'）。区分は 手洗い／洗車機／その他。
 * 手洗いのときは、使った溶剤を3つの欄に複数入れられる。洗車機のときはコーティングの欄だけ出す。
 *   shampoos: シャンプー、preps: 下地処理、coatings: コーティング（すべて文字列の配列）
 *   durationMonths: コーティングの持続の目安（か月）→ ホームの予定に塗り直しの目安を出す
 * 以前の形式（区分「コーティング」、coatingName）も読めるようにしてある。
 */

const WASH_CATEGORIES = ['手洗い', '洗車機', 'その他'];
const PRODUCT_GROUPS = [
  { key: 'shampoos', label: 'シャンプー', placeholder: '例：○○ カーシャンプー', cats: ['手洗い'] },
  { key: 'preps', label: '下地処理', placeholder: '例：鉄粉除去剤、粘土', cats: ['手洗い'] },
  { key: 'coatings', label: 'コーティング', placeholder: '例：ガラス系 ○○', cats: ['手洗い', '洗車機'] },
];
const groupShown = (g, cat) => g.cats.includes(cat);
const productsShown = cat => PRODUCT_GROUPS.some(g => groupShown(g, cat));

const washRecs = () => state.records.filter(r => r.type === 'wash').sort(byDateDesc);

function coatingsOf(r) {
  if (Array.isArray(r.coatings) && r.coatings.length) return r.coatings;
  if (r.category === 'コーティング') return [r.coatingName || 'コーティング'];
  return r.coatingName ? [r.coatingName] : [];
}
const hasCoating = r => coatingsOf(r).length > 0;
const washCategory = r => (r.category === 'コーティング' ? '手洗い' : r.category);

// いちばん新しいコーティング（ホームの予定にも使う）
function latestCoating(records) {
  return records.filter(r => r.type === 'wash' && hasCoating(r)).sort(byDateDesc)[0] || null;
}

function describeWash(r) {
  const extra = [r.shop];
  const names = [...(r.shampoos || []), ...(r.preps || []), ...coatingsOf(r)];
  if (names.length) extra.push(names.join('、'));
  const base = { 手洗い: '手洗い洗車', 洗車機: '洗車機', その他: '洗車（その他）' }[washCategory(r)] || '洗車';
  return { title: `${base}${hasCoating(r) ? '＋コーティング' : ''}`, extra };
}

// 過去に使った溶剤の名前（入力候補）
function productHistory(key) {
  const set = new Set();
  for (const r of state.records) {
    if (r.type !== 'wash') continue;
    const list = key === 'coatings' ? coatingsOf(r) : r[key] || [];
    list.forEach(n => n && set.add(n));
  }
  return [...set];
}

/* ---------- ページ ---------- */
function daysAgo(dateStr) {
  const d = -daysUntil(dateStr);
  return d <= 0 ? '今日' : `${d}日前`;
}

function renderWash() {
  const view = ['manual', 'calc'].includes(state.washView) ? state.washView : 'log';
  const seg = `<div class="seg wide wash-seg" role="tablist">
      <button class="${view === 'log' ? 'on' : ''}" data-action="wash-view" data-view="log">記録</button>
      <button class="${view === 'manual' ? 'on' : ''}" data-action="wash-view" data-view="manual">📖 マニュアル${state.chemicals?.length ? `<small> ${state.chemicals.length}</small>` : ''}</button>
      <button class="${view === 'calc' ? 'on' : ''}" data-action="wash-view" data-view="calc">🧮 希釈計算</button>
    </div>`;
  return seg + (view === 'manual' ? renderChemicals() : view === 'calc' ? renderDilutionCalc() : renderWashLog());
}

function renderWashLog() {
  const rs = washRecs();
  const last = rs[0];
  const coat = latestCoating(state.records);
  const year = todayStr().slice(0, 4);
  const thisYear = rs.filter(r => r.date.startsWith(year));
  const yearCost = thisYear.reduce((s, r) => s + (r.cost || 0), 0);
  let coatNext = '';
  if (coat?.durationMonths) {
    const due = addMonths(coat.date, coat.durationMonths);
    const d = daysUntil(due);
    coatNext = `<div class="wash-next ${d < 0 ? 'over' : d <= 30 ? 'soon' : ''}">塗り直しの目安 ${dateJa(due)}（${d < 0 ? `${-d}日過ぎています` : `あと${d}日`}）</div>`;
  }
  return `
    <button class="btn primary wide" data-action="wash-new">＋ 洗車を記録</button>
    <div class="stat-grid">
      <div class="stat"><div class="stat-label">最後の洗車</div><div class="stat-value small">${last ? daysAgo(last.date) : '—'}</div>
        ${last ? `<div class="stat-sub">${esc(washCategory(last))} · ${esc(last.date.replaceAll('-', '/'))}</div>` : ''}</div>
      <div class="stat"><div class="stat-label">${year}年の洗車</div><div class="stat-value small">${thisYear.length}<small> 回</small></div>
        <div class="stat-sub">${yen(yearCost)}</div></div>
    </div>

    <h3 class="section-title">最後のコーティング</h3>
    ${coat ? `<button class="card coat-card" data-action="edit-record" data-id="${esc(coat.id)}">
        <div class="row-title">${esc(coatingsOf(coat).join('、'))}</div>
        <div class="row-sub">${esc(dateJa(coat.date))}（${daysAgo(coat.date)}）${coat.durationMonths ? ` · 持続の目安 ${esc(coat.durationMonths)}か月` : ''}</div>
        ${coatNext}
      </button>`
      : `<div class="empty small">手洗いか洗車機でコーティングを記録すると、ここに出ます。</div>`}

    <h3 class="section-title">洗車の記録</h3>
    ${rs.length ? `<div class="list">${rs.map(washRow).join('')}</div>`
      : `<div class="empty">まだ記録がありません。「洗車を記録」から始めましょう。</div>`}`;
}

function washRow(r) {
  const groups = PRODUCT_GROUPS.map(g => {
    const list = g.key === 'coatings' ? coatingsOf(r) : r[g.key] || [];
    return list.length ? `<span class="prod"><b>${g.label}</b> ${esc(list.join('、'))}</span>` : '';
  }).join('');
  const icon = washCategory(r) === '手洗い' ? '🧽' : washCategory(r) === '洗車機' ? '🚿' : '🫧';
  return `
    <button class="row wash-row" data-action="edit-record" data-id="${esc(r.id)}">
      <span class="row-icon">${icon}</span>
      <span class="row-main">
        <span class="row-title">${esc(describeWash(r).title)}</span>
        <span class="row-sub">${esc([dateJa(r.date), r.shop].filter(Boolean).join(' · '))}</span>
        ${groups ? `<span class="prods">${groups}</span>` : ''}
      </span>
      <span class="row-amount">${yen(r.cost)}</span>
    </button>`;
}

/* ---------- 入力フォーム ---------- */
function productInput(group, value) {
  return `<div class="prod-row">
    <input name="${group.key}" value="${esc(value)}" placeholder="${esc(group.placeholder)}" list="dl-${group.key}">
    <button type="button" class="prod-del" data-prod-del aria-label="この行を消す">✕</button>
    <span class="prod-spec">${prodSpec(value)}</span>
  </div>`;
}
// 名前がマニュアルと合えば、希釈倍率や施工方式をすぐ下に出す
function prodSpec(name) {
  const c = findChemical(name);
  if (!c) return '';
  const extra = isShampoo(c) ? dilutionAmount(c.dilution) : '';
  return `📖 ${specBadges(c)}${extra ? ` <span class="prod-spec-sub">${esc(extra)}</span>` : ''}`;
}
// マニュアルに登録したもの（この種類）から選ぶボタン。押すと空いている欄に入る。もう一度押すと外す
function manualPicks(key, values) {
  const list = chemicalsSorted().filter(c => c.kind === key);
  if (!list.length) return '';
  return `<div class="prod-picks">
    <div class="prod-picks-head">📖 マニュアルから選ぶ</div>
    <div class="chips">${list.map(c => `<button type="button" class="filter ${values.includes(c.name) ? 'on' : ''}" data-prod-pick="${key}" data-name="${esc(c.name)}" aria-pressed="${values.includes(c.name)}">${esc(c.name)}</button>`).join('')}</div>
  </div>`;
}
// 入力欄の中身に合わせて、選ぶボタンの on/off をそろえる
function syncPicks(group) {
  const names = [...group.querySelectorAll('.prod-row input')].map(i => i.value.trim());
  group.querySelectorAll('[data-prod-pick]').forEach(b => {
    const on = names.includes(b.dataset.name);
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on);
  });
}
// 記録の入力候補：過去に使ったもの＋マニュアルに登録したもの
const productOptions = key => [...new Set([...productHistory(key), ...(state.chemicals || []).filter(c => c.kind === key).map(c => c.name)])];

function openWashForm(rec) {
  const isNew = !rec;
  const r = rec || { date: todayStr(), category: '手洗い' };
  const cat = washCategory(r);
  const lists = {};
  for (const g of PRODUCT_GROUPS) {
    const v = g.key === 'coatings' ? coatingsOf(r) : r[g.key] || [];
    lists[g.key] = v.length ? v : [''];
  }
  openSheet(`
    ${sheetHeader(isNew ? '洗車を記録' : '洗車の記録')}
    <form id="sheet-form" class="form" autocomplete="off">
      <div class="chips" role="radiogroup" aria-label="洗車の方法">
        ${WASH_CATEGORIES.map(c => `<label class="chip"><input type="radio" name="category" value="${c}" ${c === cat ? 'checked' : ''}><span>${c}</span></label>`).join('')}
      </div>
      <div class="field-row">
        <label class="field"><span>日付</span><input name="date" type="date" required value="${esc(r.date)}"></label>
        <label class="field"><span>金額（円）</span><input name="cost" inputmode="numeric" pattern="[0-9]*" value="${esc(r.cost ?? '')}"></label>
      </div>
      <label class="field"><span>場所・店舗</span><input name="shop" value="${esc(r.shop)}" placeholder="例：自宅、○○洗車場" data-history="wash:shop" data-history-label="場所・店舗"></label>
      <div id="hand-wash" class="sub-form" ${productsShown(cat) ? '' : 'hidden'}>
        ${PRODUCT_GROUPS.map(g => `
          <div class="prod-group" data-group="${g.key}" ${groupShown(g, cat) ? '' : 'hidden'}>
            <div class="prod-head">${g.label}</div>
            <div class="prod-list">${lists[g.key].map(v => productInput(g, v)).join('')}</div>
            <button type="button" class="link add-prod" data-prod-add="${g.key}">＋ ${g.label}を追加</button>
            ${manualPicks(g.key, lists[g.key])}
            <datalist id="dl-${g.key}">${productOptions(g.key).map(n => `<option value="${esc(n)}">`).join('')}</datalist>
          </div>`).join('')}
        <label class="field"><span>コーティングの持続の目安（か月）</span><input name="durationMonths" inputmode="numeric" pattern="[0-9]*" value="${esc(r.durationMonths ?? '')}" placeholder="例：6"></label>
        <p class="hint">入れておくと、ホームの「これからの予定」に塗り直しの目安が出ます。</p>
      </div>
      <label class="field"><span>メモ</span><textarea name="memo" rows="2">${esc(r.memo)}</textarea></label>
      ${isNew ? '' : `<button type="button" class="btn danger" data-action="delete-record" data-id="${esc(rec.id)}">この記録を削除</button>`}
    </form>`, sheet => {
    const form = $('#sheet-form', sheet);
    form.addEventListener('change', e => {
      if (e.target.name !== 'category') return;
      const c = e.target.value;
      $('#hand-wash', sheet).hidden = !productsShown(c);
      for (const g of PRODUCT_GROUPS) $(`.prod-group[data-group=${g.key}]`, sheet).hidden = !groupShown(g, c);
    });
    form.addEventListener('input', e => {
      const spec = e.target.closest('.prod-row')?.querySelector('.prod-spec');
      if (spec) spec.innerHTML = prodSpec(e.target.value);
      const group = e.target.closest('.prod-group');
      if (group) syncPicks(group);
    });
    form.addEventListener('click', e => {
      const pick = e.target.closest('[data-prod-pick]');
      if (pick) {
        const g = PRODUCT_GROUPS.find(x => x.key === pick.dataset.prodPick);
        const group = pick.closest('.prod-group');
        const list = group.querySelector('.prod-list');
        const name = pick.dataset.name;
        const inputs = [...list.querySelectorAll('input')];
        const hit = inputs.find(i => i.value.trim() === name);
        if (hit) {
          // もう選んであれば外す（最後の1行は空にするだけ）
          if (list.children.length > 1) hit.closest('.prod-row').remove();
          else { hit.value = ''; hit.closest('.prod-row').querySelector('.prod-spec').innerHTML = ''; }
        } else {
          const empty = inputs.find(i => !i.value.trim());
          if (empty) {
            empty.value = name;
            empty.closest('.prod-row').querySelector('.prod-spec').innerHTML = prodSpec(name);
          } else list.insertAdjacentHTML('beforeend', productInput(g, name));
        }
        syncPicks(group);
        return;
      }
      const add = e.target.closest('[data-prod-add]');
      if (add) {
        const g = PRODUCT_GROUPS.find(x => x.key === add.dataset.prodAdd);
        const list = add.parentElement.querySelector('.prod-list');
        list.insertAdjacentHTML('beforeend', productInput(g, ''));
        list.lastElementChild.querySelector('input').focus();
        return;
      }
      const del = e.target.closest('[data-prod-del]');
      if (del) {
        const list = del.closest('.prod-list');
        const group = del.closest('.prod-group');
        if (list.children.length > 1) del.parentElement.remove();
        else { del.parentElement.querySelector('input').value = ''; del.parentElement.querySelector('.prod-spec').innerHTML = ''; }
        syncPicks(group);
      }
    });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const f = new FormData(form);
      const category = f.get('category') || '手洗い';
      const pick = key => (groupShown(PRODUCT_GROUPS.find(g => g.key === key), category)
        ? f.getAll(key).map(s => s.trim()).filter(Boolean) : []);
      const coatings = pick('coatings');
      const record = {
        id: rec?.id || DB.uid(),
        vehicleId: state.vehicle.id,
        type: 'wash',
        category,
        date: f.get('date'),
        odometer: rec?.odometer ?? null,
        cost: num(f.get('cost')),
        shop: f.get('shop').trim(),
        shampoos: pick('shampoos'),
        preps: pick('preps'),
        coatings,
        durationMonths: coatings.length ? num(f.get('durationMonths')) : null,
        memo: f.get('memo').trim(),
        createdAt: rec?.createdAt || Date.now(),
        updatedAt: Date.now(),
      };
      await DB.put('records', record);
      await load();
      closeSheet();
      render();
      toast('保存しました');
    });
  });
}
