'use strict';
/*
 * 給油レシートの読み取り（iPhoneの中だけで処理する。写真はどこにも送らない）
 * 文字の読み取りには Tesseract.js（vendor/ocr/）を使う。必要になったときだけ読み込む。
 * 読み取れた項目だけを入れて、最後は人が確認して保存する。
 */

const OCR_BASE = new URL('vendor/ocr/', location.href).href;
let ocrWorkerPromise = null;
let ocrProgress = null;

function loadScriptOnce(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('読み込みに失敗しました'));
    document.head.appendChild(s);
  });
}

function getOcrWorker() {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      if (!window.Tesseract) await loadScriptOnce(OCR_BASE + 'tesseract.min.js');
      const worker = await Tesseract.createWorker('jpn', 1, {
        workerPath: OCR_BASE + 'worker.min.js',
        corePath: OCR_BASE + 'core',
        langPath: OCR_BASE + 'lang',
        workerBlobURL: false,
        logger: m => ocrProgress && ocrProgress(m),
      });
      // 日本語の文字の間に空白を入れないようにする
      await worker.setParameters({ preserve_interword_spaces: '1' });
      return worker;
    })().catch(e => { ocrWorkerPromise = null; throw e; });
  }
  return ocrWorkerPromise;
}

// 写真を読み取りやすい大きさ・白黒にする
async function prepareReceiptImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const scale = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h);
    const px = d.data;
    // 白黒にして、薄い文字（感熱紙）が読めるようにコントラストを上げる
    let min = 255, max = 0;
    const gray = new Uint8ClampedArray(w * h);
    for (let i = 0, j = 0; i < px.length; i += 4, j++) {
      const g = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      gray[j] = g;
      if (g < min) min = g;
      if (g > max) max = g;
    }
    const range = Math.max(1, max - min);
    for (let i = 0, j = 0; i < px.length; i += 4, j++) {
      const v = ((gray[j] - min) / range) * 255;
      px[i] = px[i + 1] = px[i + 2] = v;
    }
    ctx.putImageData(d, 0, 0);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function readReceiptText(file, onProgress) {
  ocrProgress = onProgress;
  try {
    const worker = await getOcrWorker();
    const canvas = await prepareReceiptImage(file);
    const { data } = await worker.recognize(canvas);
    return data.text || '';
  } finally {
    ocrProgress = null;
  }
}

/* ---------- 読み取った文字から項目を取り出す ---------- */

// 全角→半角、読み間違えやすい記号をそろえる
function normalizeReceiptLine(s) {
  return s.normalize('NFKC')
    .replace(/[￥\\]/g, '¥')
    .replace(/(\d)\s*[,，、]\s*(\d{3})(?!\d)/g, '$1,$2')
    .replace(/(\d)\s+(?=[\d.,])/g, '$1')       // 数字の間の空白
    .replace(/(\d)\s*\.\s*(\d)/g, '$1.$2')
    .replace(/(\d)\s*[lℓ](?![a-z])/gi, '$1L')  // 30.00l → 30.00L
    .replace(/リットル|リッター/g, 'L')
    .trim();
}

const yenNum = s => Number(String(s).replace(/[,.\s]/g, ''));

function parseReceiptDate(text) {
  // 日時の間の空白で区切りを判断したいので、空白は1つにまとめるだけにする
  const t = text.normalize('NFKC').replace(/[ \t\u3000]+/g, ' ').replace(/\s*([年月日.\/-])\s*/g, '$1');
  const today = new Date();
  const ok = (y, m, d) => {
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    const dt = new Date(y, m - 1, d);
    if (dt.getMonth() !== m - 1) return null;
    if (dt - today > 2 * 86400000) return null;            // 未来の日付は読み間違い
    if (today - dt > 400 * 86400000) return null;          // 1年以上前もまず違う
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };
  const tries = [
    // 令和8年12月4日 / R8.12.4
    [/(?:令和|R)(\d{1,2})[年.\/-](\d{1,2})[月.\/-](\d{1,2})/g, m => ok(2018 + +m[1], +m[2], +m[3])],
    // 2026年12月4日 / 2026/12/04 / 2026-12-04 / 2026.12.04
    [/(20\d{2})[年.\/-](\d{1,2})[月.\/-](\d{1,2})/g, m => ok(+m[1], +m[2], +m[3])],
    // 26/12/04 / 26.12.04 / 26年12月04日
    [/(?<!\d)(\d{2})[年.\/-](\d{1,2})[月.\/-](\d{1,2})(?!\d)/g, m => ok(2000 + +m[1], +m[2], +m[3])],
    // 12月4日（年なし）
    [/(?<!\d)(\d{1,2})月(\d{1,2})日/g, m => ok(today.getFullYear(), +m[1], +m[2])],
  ];
  for (const [re, f] of tries) {
    for (const m of t.matchAll(re)) {
      const v = f(m);
      if (v) return v;
    }
  }
  return null;
}

function parseFuelReceipt(text) {
  const lines = text.split(/\r?\n/).map(normalizeReceiptLine).filter(Boolean);
  const out = {};
  const compact = l => l.replace(/\s+/g, '');

  out.date = parseReceiptDate(text);

  // 給油量：「30.00L」や「数量 30.00」
  for (const l of lines) {
    const c = compact(l);
    let m = c.match(/(\d{1,3}\.\d{1,3})L/);
    if (!m && /(数量|給油量|油量|販売量)/.test(c)) m = c.match(/(\d{1,3}\.\d{1,3})/);
    if (m) { const v = Number(m[1]); if (v >= 1 && v <= 200) { out.liters = v; break; } }
  }

  // 見つからなければ、小数2桁の数（給油量はふつう 18.07 のように2桁）を給油量とみなす
  if (out.liters == null) {
    for (const l of lines) {
      const c = compact(l);
      if (/(単価|円|¥|\/L)/.test(c)) continue;
      const m = c.match(/(?<![\d.])(\d{1,3}\.\d{2,3})(?![\d])/);
      if (m) { const v = Number(m[1]); if (v >= 1 && v <= 200) { out.liters = v; break; } }
    }
  }

  // 単価：「単価 168」「@168」「168円/L」
  for (const l of lines) {
    const c = compact(l);
    let m = null;
    if (/単価/.test(c)) m = c.replace(/.*単価/, '').match(/(\d{2,3}(?:\.\d{1,2})?)/);
    if (!m) m = c.match(/@¥?(\d{2,3}(?:\.\d{1,2})?)/);
    if (!m) m = c.match(/(\d{2,3}(?:\.\d{1,2})?)円?\/L/);
    if (m) { const v = Number(m[1]); if (v >= 80 && v <= 400) { out.unitPrice = v; break; } }
  }

  // 金額：合計などの行。お預かり・お釣り・税の行は除く
  const skip = /(預|釣|つり|税|ポイント|pt|P残|対象|内訳|値引|割引|単価)/i;
  const priorities = [/合計|合 計|お買上|お買い上げ|御買上|ご請求|請求額|領収金額|現計|お支払/, /小計|金額|計/];
  const amountIn = c => {
    // 「4.475円」のようにカンマが点に読まれることもあるので、点の後ろが3桁なら千の位の区切りとみなす
    const ms = [...c.matchAll(/¥?(\d{1,3}(?:[,.]\d{3})+(?!\d)|\d{3,7})(?:円)?/g)]
      .map(m => yenNum(m[1])).filter(v => v >= 100 && v <= 500000);
    return ms.length ? ms[ms.length - 1] : null; // 行の右端の金額
  };
  for (const re of priorities) {
    for (const l of lines) {
      const c = compact(l);
      if (!re.test(c) || skip.test(c)) continue;
      const v = amountIn(c.replace(/^.*?(合計|お買上|お買い上げ|御買上|ご請求|請求額|領収金額|現計|お支払|小計|金額|計)/, ''));
      if (v != null) { out.cost = v; break; }
    }
    if (out.cost != null) break;
  }

  // 油種
  const all = compact(lines.join(''));
  if (/ハイオク|プレミアム|ハイ才ク/.test(all)) out.fuelType = 'ハイオク';
  else if (/軽油|ディーゼル/.test(all)) out.fuelType = '軽油';
  else if (/レギュラー|レギユラー|レギュラ/.test(all)) out.fuelType = 'レギュラー';

  // スタンド名：ブランド名が入った行
  const brand = /(ENEOS|エネオス|出光|apollostation|アポロステーション|コスモ|COSMO|Shell|シェル|昭和シェル|キグナス|宇佐美|USAMI|JA-SS|コストコ|ゼネラル|ESSO|エッソ|モービル|Mobil|太陽石油|SOLATO|三菱)/i;
  for (const l of lines) {
    if (brand.test(l)) { out.station = l.replace(/\s{2,}/g, ' ').slice(0, 30); break; }
  }

  // つじつま合わせ：金額・単価・量のうち2つから残りを出す。3つあって合わないときは量と単価を信じる
  const { liters: l, unitPrice: u, cost: c } = out;
  if (l && u && c && Math.abs(l * u - c) / c > 0.05) {
    if (Math.abs(Math.round(l * u) - c) / c > 0.05) out.costMismatch = true;
  }
  return out;
}
