'use strict';
// 記録の種類の定義、汎用の入力フォーム、期限・次回予定の計算。
// app.js より先に読み込む（ここでは関数と定数の定義だけを行う）。

const RECORD_TYPES = {
  fuel: { label: '給油', icon: '⛽' },
  maintenance: {
    label: '整備・車検', icon: '🔧',
    categories: ['車検', '法定点検', 'オイル交換', 'オイルエレメント交換', 'ワイパーゴム交換', '部品交換', '修理', 'その他'],
    fields: [
      { name: 'content', label: '作業内容', type: 'text', placeholder: '例：エンジンオイル 0W-20 4L' },
      { name: 'shop', label: '店舗・作業した人', type: 'text', placeholder: '例：○○ディーラー、自分で', history: '店舗' },
      { name: 'nextDate', label: '次回予定日', type: 'date', half: true },
      { name: 'nextOdometer', label: '次回予定距離（km）', type: 'number', half: true },
    ],
  },
  insurance: {
    label: '保険', icon: '🛡️',
    categories: ['任意保険', '自賠責'],
    fields: [
      { name: 'company', label: '保険会社', type: 'text', half: true },
      { name: 'policyNo', label: '証券番号', type: 'text', half: true },
      { name: 'startDate', label: '補償開始日', type: 'date', half: true },
      { name: 'endDate', label: '満了日', type: 'date', half: true },
      { name: 'coverage', label: '主な補償内容', type: 'textarea', placeholder: '例：対人・対物無制限、車両保険あり' },
    ],
    costLabel: '保険料（円）',
    odometerOptional: true,
  },
  wash: {
    label: '洗車', icon: '🧽',
    categories: ['手洗い', '洗車機', 'コーティング', 'その他'],
    fields: [
      { name: 'shop', label: '店舗', type: 'text', history: '店舗' },
      { name: 'coatingName', label: 'コーティングの種類', type: 'text', half: true, placeholder: '例：ガラス系' },
      { name: 'durationMonths', label: '持続期間（か月）', type: 'number', half: true },
    ],
    odometerOptional: true,
  },
  tire: {
    label: 'タイヤ', icon: '🛞',
    categories: ['ローテーション', '交換', '夏冬履き替え', '空気圧点検'],
    fields: [
      { name: 'brandSize', label: '銘柄・サイズ', type: 'text', placeholder: '例：ブリヂストン 195/65R15' },
      { name: 'treadDepth', label: '溝の深さ（mm）', type: 'number', half: true },
    ],
  },
  other: {
    label: 'その他費用', icon: '💴',
    categories: ['自動車税', '駐車場', '高速代', 'ローン', '車用品', 'その他'],
    fields: [
      { name: 'content', label: '内容', type: 'text' },
    ],
    odometerOptional: true,
  },
};
const TYPE_ORDER = ['fuel', 'maintenance', 'insurance', 'wash', 'tire', 'other'];

// 次回の目安（入力がないときの自動提案）
const OIL_INTERVAL_KM = 5000;
const WIPER = 'ワイパーゴム交換'; // 自分で交換することが多いので、店舗に「自分で」を入れ、走行距離は任意
const WIPER_MONTHS = 12;

function addMonths(dateStr, months) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const x = new Date(y, m - 1 + months, d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

function daysUntil(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const t = new Date(); t.setHours(0, 0, 0, 0);
  return Math.round((new Date(y, m - 1, d) - t) / 86400000);
}

// 記録の一覧に出す見出しと補足
function describeRecord(r) {
  const t = RECORD_TYPES[r.type] || { label: r.type };
  const head = r.category || t.label;
  switch (r.type) {
    case 'maintenance': return { title: head, extra: [r.content, r.shop] };
    case 'insurance': return { title: `${head}${r.company ? ' ' + r.company : ''}`, extra: [r.endDate && `満了 ${r.endDate.replaceAll('-', '/')}`] };
    case 'wash': return describeWash(r);
    case 'tire': return describeTire(r) || { title: `タイヤ ${head}`, extra: [r.brandSize, r.treadDepth != null && `溝 ${r.treadDepth}mm`] };
    case 'other': return { title: head, extra: [r.content] };
    default: return { title: t.label, extra: [] };
  }
}

/*
 * これからの予定・期限
 * 種類（と区分）ごとに一番新しい記録だけを見て、次回の日付・距離を出す。
 * 例：オイル交換を2回記録したら、新しいほうの「次回」だけが残る。
 */
function computeUpcoming(records, vehicle, odoNow) {
  const latest = {};
  const newer = (a, b) => !b || a.date > b.date || (a.date === b.date && (a.odometer || 0) > (b.odometer || 0));
  for (const r of records) {
    if (r.type === 'fuel') continue;
    const key = `${r.type}:${r.category || ''}`;
    if (newer(r, latest[key])) latest[key] = r;
  }
  const items = [];
  const push = (r, title, dueDate, dueOdo, note) => {
    if (!dueDate && dueOdo == null) return;
    const days = dueDate ? daysUntil(dueDate) : null;
    const kmLeft = dueOdo != null && odoNow ? dueOdo - odoNow : null;
    const overdue = (days != null && days < 0) || (kmLeft != null && kmLeft < 0);
    const soon = !overdue && ((days != null && days <= 30) || (kmLeft != null && kmLeft <= 500));
    items.push({ id: r?.id, title, dueDate, dueOdo, days, kmLeft, overdue, soon, note });
  };

  let hasShaken = false;
  for (const r of Object.values(latest)) {
    if (r.type === 'maintenance') {
      let nextOdo = r.nextOdometer;
      let note = '';
      if (nextOdo == null && !r.nextDate && r.category === 'オイル交換' && r.odometer) {
        nextOdo = r.odometer + OIL_INTERVAL_KM; note = '目安';
      }
      if (r.category === '車検') hasShaken = true;
      push(r, `次の${r.category}`, r.nextDate, nextOdo, note);
    } else if (r.type === 'insurance') {
      push(r, `${r.category}の満了`, r.endDate, null);
    }
  }
  const coat = latestCoating(records);
  if (coat?.durationMonths) push(coat, 'コーティングの塗り直し', addMonths(coat.date, coat.durationMonths), null, '目安');
  if (!hasShaken && vehicle?.shakenExpiry) {
    push(null, '車検の満了', vehicle.shakenExpiry, null, '車両情報');
  }
  items.push(...tireAlerts());
  // 期限切れ → 近い順（日付と距離のうち先に来そうなほう。距離は1日50kmで換算）
  const score = it => it.text ? 0 : Math.min(it.days ?? Infinity, it.kmLeft != null ? it.kmLeft / 50 : Infinity);
  items.sort((a, b) => (b.overdue - a.overdue) || score(a) - score(b));
  return items;
}

function upcomingText(it) {
  const parts = [];
  if (it.dueDate) {
    parts.push(it.days < 0 ? `${-it.days}日過ぎています` : it.days === 0 ? '今日' : `あと${it.days}日`);
  }
  if (it.dueOdo != null) {
    if (it.kmLeft == null) parts.push(`${Math.round(it.dueOdo).toLocaleString('ja-JP')} km`);
    else parts.push(it.kmLeft < 0 ? `${Math.round(-it.kmLeft).toLocaleString('ja-JP')} km 超過` : `あと${Math.round(it.kmLeft).toLocaleString('ja-JP')} km`);
  }
  return parts.join(' / ');
}

/* ---------- 給油以外の記録の入力フォーム ---------- */
function fieldHtml(f, value, type) {
  const v = value ?? '';
  const name = `name="${f.name}"`;
  let input;
  if (f.type === 'textarea') input = `<textarea ${name} rows="2" placeholder="${esc(f.placeholder || '')}">${esc(v)}</textarea>`;
  else if (f.type === 'date') input = `<input ${name} type="date" value="${esc(v)}">`;
  else if (f.type === 'number') input = `<input ${name} inputmode="decimal" value="${esc(v)}" placeholder="${esc(f.placeholder || '')}">`;
  else {
    const hist = f.history && type ? ` data-history="${esc(type)}:${esc(f.name)}" data-history-label="${esc(f.history)}"` : '';
    input = `<input ${name} value="${esc(v)}" placeholder="${esc(f.placeholder || '')}"${hist}>`;
  }
  return `<label class="field"><span>${esc(f.label)}</span>${input}</label>`;
}

function fieldsHtml(fields, r, type) {
  const out = [];
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (f.half && fields[i + 1]?.half) {
      out.push(`<div class="field-row">${fieldHtml(f, r[f.name], type)}${fieldHtml(fields[i + 1], r[fields[i + 1].name], type)}</div>`);
      i++;
    } else out.push(fieldHtml(f, r[f.name], type));
  }
  return out.join('');
}

function openRecordForm(type, rec) {
  const t = RECORD_TYPES[type];
  const isNew = !rec;
  const r = rec || { date: todayStr(), category: t.categories[0] };
  const odoHint = currentOdometer();
  openSheet(`
    ${sheetHeader(isNew ? `${t.label}を記録` : t.label)}
    <form id="sheet-form" class="form" autocomplete="off">
      <div class="chips" role="radiogroup" aria-label="区分">
        ${t.categories.map(c => `<label class="chip"><input type="radio" name="category" value="${esc(c)}" ${c === r.category ? 'checked' : ''}><span>${esc(c)}</span></label>`).join('')}
      </div>
      <div class="field-row">
        <label class="field"><span>日付</span><input name="date" type="date" required value="${esc(r.date)}"></label>
        <label class="field"><span>走行距離（km）${t.odometerOptional ? '（任意）' : ''}</span><input name="odometer" inputmode="numeric" pattern="[0-9]*" value="${esc(r.odometer ?? '')}" placeholder="${odoHint ? Math.round(odoHint) : ''}"></label>
      </div>
      <label class="field"><span>${esc(t.costLabel || '金額（円）')}</span><input name="cost" inputmode="numeric" pattern="[0-9]*" value="${esc(r.cost ?? '')}"></label>
      ${fieldsHtml(t.fields, r, type)}
      <p class="hint" id="suggest-hint" hidden></p>
      <label class="field"><span>メモ</span><textarea name="memo" rows="2">${esc(r.memo)}</textarea></label>
      ${isNew ? '' : `<button type="button" class="btn danger" data-action="delete-record" data-id="${esc(rec.id)}">この記録を削除</button>`}
    </form>`, sheet => {
    const form = $('#sheet-form', sheet);
    const hint = $('#suggest-hint', sheet);
    // 区分に応じた次回の提案（空欄のときだけ）。自動で入れた値は区分を変えたら取り消す
    const auto = {};
    const autoFill = (name, value) => {
      if (!form[name].value || form[name].value === auto[name]) { form[name].value = value; auto[name] = value; return true; }
      return false;
    };
    const clearAuto = name => {
      if (form[name] && auto[name] && form[name].value === auto[name]) form[name].value = '';
      delete auto[name];
    };
    const suggest = () => {
      const cat = form.category.value;
      const wiper = type === 'maintenance' && cat === WIPER;
      if (!(type === 'maintenance' && cat === '車検') && !wiper) clearAuto('nextDate');
      if (!wiper) clearAuto('shop');
      let msg = '';
      if (type === 'maintenance' && cat === 'オイル交換') {
        msg = `次回の距離が空欄なら、${OIL_INTERVAL_KM.toLocaleString('ja-JP')}km後を目安として予定に出します。`;
      } else if (wiper) {
        autoFill('shop', '自分で');
        const fit = wiperSummary(state.vehicle);
        msg = (fit.length ? `適合：${fit.join(' / ')}。` : '車両情報に適合ワイパーゴムを入れておくと、ここに出ます。') + '走行距離は空欄でも保存できます。';
        if (form.date.value && autoFill('nextDate', addMonths(form.date.value, WIPER_MONTHS))) msg = `ワイパーゴムは1年ごとの交換が目安なので、次回予定日に1年後を入れました。${msg}`;
      } else if (type === 'maintenance' && cat === '車検' && form.date.value) {
        if (autoFill('nextDate', addMonths(form.date.value, 24))) msg = '次回予定日に2年後を入れました。車検証の満了日に合わせて直してください。';
      } else if (type === 'insurance' && form.startDate.value) {
        if (autoFill('endDate', addMonths(form.startDate.value, 12))) msg = '満了日に1年後を入れました。証券に合わせて直してください。';
      } else if (type === 'wash' && cat === 'コーティング') {
        msg = '持続期間を入れると、塗り直しの目安を予定に出します。';
      }
      hint.textContent = msg;
      hint.hidden = !msg;
    };
    form.addEventListener('change', suggest);
    if (isNew) suggest();

    form.addEventListener('submit', async e => {
      e.preventDefault();
      const f = new FormData(form);
      const odometer = num(f.get('odometer'));
      if (!t.odometerOptional && odometer == null && f.get('category') !== WIPER) {
        toast('走行距離を入れてください');
        return;
      }
      const record = {
        id: rec?.id || DB.uid(),
        vehicleId: state.vehicle.id,
        type,
        category: f.get('category') || t.categories[0],
        date: f.get('date'),
        odometer,
        cost: num(f.get('cost')),
        memo: (f.get('memo') || '').trim(),
        createdAt: rec?.createdAt || Date.now(),
        updatedAt: Date.now(),
      };
      for (const fd of t.fields) {
        const raw = f.get(fd.name);
        record[fd.name] = fd.type === 'number' ? num(raw) : (raw || '').trim();
      }
      await DB.put('records', record);
      await load();
      closeSheet();
      render();
      toast('保存しました');
    });
  });
}

function openTypePicker() {
  openSheet(`
    <div class="sheet-head">
      <button type="button" class="link" data-action="close">キャンセル</button>
      <h2>何を記録しますか</h2><span></span>
    </div>
    <div class="type-grid">
      ${TYPE_ORDER.map(k => `<button class="type-btn" data-action="new-record" data-type="${k}">
        <span class="type-icon">${RECORD_TYPES[k].icon}</span><span>${RECORD_TYPES[k].label}</span></button>`).join('')}
    </div>`);
}
