'use strict';
/*
 * 洗車ケミカルのマニュアル（洗車タブの「マニュアル」）
 * 車ごとではなく共通なので、meta の 'chemicals'（配列）に入れる。バックアップにもそのまま入る。
 *   { id, kind: 'shampoos' | 'preps' | 'coatings', name,
 *     dilution: シャンプーの希釈倍率（文字列。「100」「100〜200」など）,
 *     methods: 下地処理・コーティングの施工方式（'乾式' | '湿式' | '半湿式' を複数選べる。以前の method 1つも読む）,
 *     wipe: 拭き取り（'要' | '不要'）,
 *     steps: 手順, memo: メモ, createdAt, updatedAt }
 * kind は洗車記録の PRODUCT_GROUPS の key と同じにして、記録の入力欄で名前が合えば要点を出す。
 */

const CHEM_KINDS = [
  { key: 'shampoos', label: 'シャンプー', icon: '🫧' },
  { key: 'preps', label: '下地処理', icon: '🧪' },
  { key: 'coatings', label: 'コーティング', icon: '✨' },
];
const CHEM_METHODS = ['乾式', '湿式', '半湿式'];
const CHEM_WIPES = ['要', '不要'];
const CHEM_METHOD_HINT = { 乾式: '乾いたボディに、乾いたクロスで施工', 湿式: '濡れたボディに施工', 半湿式: '乾いたボディに、濡らして固く絞ったクロスで施工' };
const chemKind = key => CHEM_KINDS.find(k => k.key === key) || CHEM_KINDS[0];
const isShampoo = c => c.kind === 'shampoos';
// 施工方式（複数）。以前の形式（method に1つ）も読む。並びは 乾式→湿式→半湿式 にそろえる
function methodsOf(c) {
  const list = Array.isArray(c.methods) ? c.methods : c.method ? [c.method] : [];
  return CHEM_METHODS.filter(m => list.includes(m));
}
function methodSummary(c) {
  const ms = methodsOf(c);
  if (!ms.length) return '';
  if (ms.length === 1) return CHEM_METHOD_HINT[ms[0]];
  return ms.length === CHEM_METHODS.length ? 'どの方式でも施工できる' : `${ms.join('・')}どちらでも施工できる`;
}

function chemicalsSorted() {
  const order = Object.fromEntries(CHEM_KINDS.map((k, i) => [k.key, i]));
  return (state.chemicals || []).slice()
    .sort((a, b) => (order[a.kind] - order[b.kind]) || a.name.localeCompare(b.name, 'ja'));
}
const findChemical = name => {
  const n = String(name || '').trim();
  return n ? (state.chemicals || []).find(c => c.name === n) : null;
};

// 「100」「100倍」「100〜200」などから数字を取り出す（全角も可）
function dilutionNumbers(s) {
  return (String(s || '').normalize('NFKC').match(/\d+(\.\d+)?/g) || []).map(Number).filter(n => n > 0);
}
function dilutionLabel(s) {
  const t = String(s || '').trim();
  if (!t) return '';
  return /倍/.test(t) ? t : `${t}倍`;
}
// 水10Lに入れる量の目安（例：100倍 → 約100ml、100〜200倍 → 約50〜100ml）
function dilutionAmount(s, liters = 10) {
  const ns = dilutionNumbers(s);
  if (!ns.length) return '';
  const ml = ns.map(n => liters * 1000 / n).sort((a, b) => a - b);
  const r = v => (v >= 10 ? Math.round(v) : Math.round(v * 10) / 10).toLocaleString('ja-JP');
  const lo = ml[0], hi = ml[ml.length - 1];
  return `水${liters}Lに約${lo === hi ? r(lo) : `${r(lo)}〜${r(hi)}`}ml`;
}

// 一覧・詳細・記録の入力欄で使う要点のバッジ
function chemSpecs(c) {
  if (isShampoo(c)) {
    return c.dilution ? [{ text: dilutionLabel(c.dilution), cls: 'dil' }] : [];
  }
  const out = [];
  methodsOf(c).forEach(m => out.push({ text: m, cls: 'method' }));
  if (c.wipe) out.push({ text: c.wipe === '要' ? '拭き取り要' : '拭き取り不要', cls: c.wipe === '要' ? 'wipe' : 'nowipe' });
  return out;
}
const specBadges = c => chemSpecs(c).map(s => `<span class="spec ${s.cls}">${esc(s.text)}</span>`).join('');

/* ---------- ページ ---------- */
function renderChemicals() {
  const all = chemicalsSorted();
  const filter = CHEM_KINDS.some(k => k.key === state.chemFilter) ? state.chemFilter : 'all';
  const bar = `<div class="filter-bar">
    ${[{ key: 'all', label: 'すべて' }, ...CHEM_KINDS].map(k => `<button class="filter ${filter === k.key ? 'on' : ''}" data-action="chem-filter" data-kind="${k.key}">${k.label}</button>`).join('')}
  </div>`;
  const shown = all.filter(c => filter === 'all' || c.kind === filter);
  const groups = CHEM_KINDS.map(k => ({ k, list: shown.filter(c => c.kind === k.key) })).filter(g => g.list.length);
  return `
    <button class="btn primary wide" data-action="chem-new">＋ マニュアルを追加</button>
    ${all.length ? bar : ''}
    ${groups.length ? groups.map(g => `
      <h3 class="section-title">${g.k.label}</h3>
      <div class="list">${g.list.map(chemRow).join('')}</div>`).join('')
      : `<div class="empty">${all.length ? 'この種類のマニュアルはまだありません。'
        : 'シャンプーの希釈倍率や、下地処理・コーティングの施工方式（乾式・湿式・半湿式）と拭き取りの要否を登録しておくと、ここでサッと確認できます。'}</div>`}`;
}

function chemRow(c) {
  const sub = isShampoo(c) ? dilutionAmount(c.dilution) : methodSummary(c);
  return `
    <button class="row chem-row" data-action="chem-open" data-id="${esc(c.id)}">
      <span class="row-icon">${chemKind(c.kind).icon}</span>
      <span class="row-main">
        <span class="row-title">${esc(c.name)}</span>
        ${sub ? `<span class="row-sub">${esc(sub)}</span>` : ''}
      </span>
      <span class="specs">${specBadges(c) || '<span class="spec none">未設定</span>'}</span>
    </button>`;
}

/* ---------- 詳細（見るだけ） ---------- */
function openChemicalDetail(id) {
  const c = (state.chemicals || []).find(x => x.id === id);
  if (!c) return;
  const facts = isShampoo(c)
    ? [['希釈倍率', c.dilution ? dilutionLabel(c.dilution) : '—'], ['目安', dilutionAmount(c.dilution) || '—']]
    : [['施工方式', methodsOf(c).map(m => `${m}（${CHEM_METHOD_HINT[m]}）`).join('\n') || '—'], ['拭き取り', c.wipe ? (c.wipe === '要' ? '必要' : '不要') : '—']];
  openSheet(`
    <div class="sheet-head">
      <button type="button" class="link" data-action="close">閉じる</button>
      <h2>${esc(chemKind(c.kind).label)}</h2>
      <button type="button" class="link strong" data-action="chem-edit" data-id="${esc(c.id)}">編集</button>
    </div>
    <div class="chem-detail">
      <div class="chem-name">${esc(c.name)}</div>
      <div class="specs big">${specBadges(c)}</div>
      <dl class="chem-facts">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      ${isShampoo(c) && dilutionNumbers(c.dilution).length ? `<button type="button" class="btn wide" data-action="calc-from-chem" data-dil="${esc(c.dilution)}">🧮 この倍率で水の量から計算する</button>` : ''}
      ${c.steps ? `<h3 class="section-title">手順</h3><div class="card chem-text">${esc(c.steps)}</div>` : ''}
      ${c.memo ? `<h3 class="section-title">メモ・注意</h3><div class="card chem-text">${esc(c.memo)}</div>` : ''}
    </div>`);
}

/* ---------- 入力フォーム ---------- */
function openChemicalForm(chem, kind) {
  const isNew = !chem;
  const c = chem || { kind: kind || 'shampoos' };
  const radios = (name, opts, cur) => opts.map(o =>
    `<label class="chip"><input type="radio" name="${name}" value="${o}" ${o === cur ? 'checked' : ''}><span>${o}</span></label>`).join('');
  openSheet(`
    ${sheetHeader(isNew ? 'マニュアルを追加' : 'マニュアルを編集')}
    <form id="sheet-form" class="form" autocomplete="off">
      <div class="chips" role="radiogroup" aria-label="種類">
        ${CHEM_KINDS.map(k => `<label class="chip"><input type="radio" name="kind" value="${k.key}" ${k.key === c.kind ? 'checked' : ''}><span>${k.label}</span></label>`).join('')}
      </div>
      <label class="field"><span>商品名</span><input name="name" required value="${esc(c.name)}" placeholder="例：○○ カーシャンプー" list="dl-chem-names"></label>
      <datalist id="dl-chem-names">${[...new Set(PRODUCT_GROUPS.flatMap(g => productHistory(g.key)))].map(n => `<option value="${esc(n)}">`).join('')}</datalist>
      <div id="chem-shampoo" class="sub-form" ${isShampoo(c) ? '' : 'hidden'}>
        <label class="field"><span>希釈倍率（倍）</span><input name="dilution" value="${esc(c.dilution)}" placeholder="例：100　幅があれば 100〜200"></label>
        <p class="hint" id="chem-dil-hint">${esc(dilutionAmount(c.dilution))}</p>
      </div>
      <div id="chem-apply" class="sub-form" ${isShampoo(c) ? 'hidden' : ''}>
        <div class="prod-head">施工方式</div>
        <div class="chips" role="group" aria-label="施工方式">${CHEM_METHODS.map(m =>
          `<label class="chip"><input type="checkbox" name="methods" value="${m}" ${methodsOf(c).includes(m) ? 'checked' : ''}><span>${m}</span></label>`).join('')}</div>
        <p class="hint">当てはまるものをすべて選べます。</p>
        <div class="prod-head">拭き取り</div>
        <div class="chips" role="radiogroup" aria-label="拭き取り">${radios('wipe', CHEM_WIPES, c.wipe)}</div>
      </div>
      <label class="field"><span>手順</span><textarea name="steps" rows="5" placeholder="例：&#10;1. 予洗い&#10;2. 1パネルずつ塗布&#10;3. マイクロファイバーで拭き上げ">${esc(c.steps)}</textarea></label>
      <label class="field"><span>メモ・注意</span><textarea name="memo" rows="2" placeholder="例：炎天下では使わない、硬化まで24時間">${esc(c.memo)}</textarea></label>
      ${isNew ? '' : `<button type="button" class="btn danger" data-action="chem-delete" data-id="${esc(chem.id)}">このマニュアルを削除</button>`}
    </form>`, sheet => {
    const form = $('#sheet-form', sheet);
    form.addEventListener('change', e => {
      if (e.target.name !== 'kind') return;
      const shampoo = e.target.value === 'shampoos';
      $('#chem-shampoo', sheet).hidden = !shampoo;
      $('#chem-apply', sheet).hidden = shampoo;
    });
    form.dilution.addEventListener('input', () => { $('#chem-dil-hint', sheet).textContent = dilutionAmount(form.dilution.value); });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const f = new FormData(form);
      const k = CHEM_KINDS.some(x => x.key === f.get('kind')) ? f.get('kind') : 'shampoos';
      const shampoo = k === 'shampoos';
      const item = {
        id: chem?.id || DB.uid(),
        kind: k,
        name: f.get('name').trim(),
        dilution: shampoo ? f.get('dilution').trim() : '',
        methods: shampoo ? [] : CHEM_METHODS.filter(m => f.getAll('methods').includes(m)),
        wipe: shampoo ? '' : (f.get('wipe') || ''),
        steps: f.get('steps').trim(),
        memo: f.get('memo').trim(),
        createdAt: chem?.createdAt || Date.now(),
        updatedAt: Date.now(),
      };
      if (!item.name) return;
      const list = (state.chemicals || []).filter(x => x.id !== item.id);
      list.push(item);
      await DB.setMeta('chemicals', list);
      await load();
      closeSheet();
      render();
      toast('保存しました');
    });
  });
}

async function deleteChemical(id) {
  if (!confirm('このマニュアルを削除しますか？')) return;
  await DB.setMeta('chemicals', (state.chemicals || []).filter(x => x.id !== id));
  await load();
  closeSheet();
  render();
  toast('削除しました');
}

// バックアップ読み込み時：マニュアルの中身を確かめて、表示で壊れない形にそろえる
function cleanChemicals(v) {
  if (!Array.isArray(v)) return [];
  const str = x => (typeof x === 'string' ? x : '');
  return v.filter(c => c && typeof c === 'object' && typeof c.id === 'string' && c.id && typeof c.name === 'string' && c.name)
    .map(c => ({
      id: c.id,
      kind: CHEM_KINDS.some(k => k.key === c.kind) ? c.kind : 'shampoos',
      name: c.name,
      dilution: str(c.dilution),
      methods: methodsOf(c),
      wipe: CHEM_WIPES.includes(c.wipe) ? c.wipe : '',
      steps: str(c.steps),
      memo: str(c.memo),
      createdAt: num(c.createdAt),
      updatedAt: num(c.updatedAt),
    }));
}

/* ---------- 希釈計算（洗車タブの「希釈計算」） ----------
 * 水の量（L）と希釈倍率（倍）から溶剤の量を出す。マニュアルの目安と同じく 溶剤 = 水 ÷ 倍率。
 * 倍率に幅があれば（100〜200 など）量も幅で出す。最後に入れた値は meta の 'dilutionCalc' に残す。
 */
const CALC_WATERS = [5, 10, 15, 20];

function dilutionResult(water, dil) {
  const w = num(water);
  const ns = dilutionNumbers(dil);
  if (!(w > 0) || !ns.length) return null;
  const ml = ns.map(n => w * 1000 / n).sort((a, b) => a - b);
  return { lo: ml[0], hi: ml[ml.length - 1] };
}
function fmtMl(v) {
  const r = v >= 100 ? Math.round(v) : v >= 10 ? Math.round(v * 10) / 10 : Math.round(v * 100) / 100;
  return r.toLocaleString('ja-JP');
}
function dilutionResultHtml(water, dil) {
  const res = dilutionResult(water, dil);
  if (!res) return '<div class="calc-empty">水の量と希釈倍率を入れると、ここに溶剤の量が出ます。</div>';
  const same = res.lo === res.hi;
  const main = same ? fmtMl(res.lo) : `${fmtMl(res.lo)}〜${fmtMl(res.hi)}`;
  const liters = res.hi >= 1000 ? `（${same ? '' : `${fmtMl(res.lo / 1000)}〜`}${fmtMl(res.hi / 1000)}L）` : '';
  return `<div class="calc-label">溶剤の量</div>
    <div class="calc-value">${esc(main)}<small> ml</small></div>
    ${liters ? `<div class="calc-sub">${esc(liters)}</div>` : ''}
    <div class="calc-sub">水 ${esc(fmtMl(num(water)))}L に ${esc(dilutionLabel(dil))}</div>`;
}

function renderDilutionCalc() {
  const c = state.dilutionCalc || { water: '10', dilution: '' };
  const presets = chemicalsSorted().filter(x => x.dilution && dilutionNumbers(x.dilution).length);
  return `
    <div class="card calc">
      <label class="field"><span>水の量（L）</span><input id="calc-water" inputmode="decimal" value="${esc(c.water)}" placeholder="例：10"></label>
      <div class="chips calc-quick">${CALC_WATERS.map(w => `<button type="button" class="filter ${String(w) === String(c.water) ? 'on' : ''}" data-action="calc-water" data-water="${w}">${w}L</button>`).join('')}</div>
      <label class="field"><span>希釈倍率（倍）</span><input id="calc-dil" inputmode="decimal" value="${esc(c.dilution)}" placeholder="例：100　幅があれば 100〜200"></label>
      ${presets.length ? `<div class="calc-presets">
        <div class="prod-head">マニュアルから選ぶ</div>
        <div class="chips">${presets.map(x => `<button type="button" class="filter ${x.dilution === c.dilution ? 'on' : ''}" data-action="calc-preset" data-dil="${esc(x.dilution)}">${esc(x.name)}<small> ${esc(dilutionLabel(x.dilution))}</small></button>`).join('')}</div>
      </div>` : ''}
      <div class="calc-result" id="calc-result">${dilutionResultHtml(c.water, c.dilution)}</div>
    </div>
    <p class="note">溶剤の量 ＝ 水の量 ÷ 希釈倍率（例：水10Lに100倍なら100ml）。</p>`;
}

async function setDilutionCalc(patch, rerender) {
  state.dilutionCalc = { ...(state.dilutionCalc || { water: '10', dilution: '' }), ...patch };
  if (rerender) render();
  else {
    const el = $('#calc-result');
    if (el) el.innerHTML = dilutionResultHtml(state.dilutionCalc.water, state.dilutionCalc.dilution);
    document.querySelectorAll('[data-action=calc-water]').forEach(b => b.classList.toggle('on', b.dataset.water === String(state.dilutionCalc.water)));
    document.querySelectorAll('[data-action=calc-preset]').forEach(b => b.classList.toggle('on', b.dataset.dil === state.dilutionCalc.dilution));
  }
  clearTimeout(setDilutionCalc._t);
  setDilutionCalc._t = setTimeout(() => DB.setMeta('dilutionCalc', state.dilutionCalc).catch(() => {}), 400);
}

document.addEventListener('input', e => {
  if (e.target.id === 'calc-water') setDilutionCalc({ water: e.target.value });
  else if (e.target.id === 'calc-dil') setDilutionCalc({ dilution: e.target.value });
});
