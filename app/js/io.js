// 問題データの検証、CSV/JSONの取り込み、バックアップの書き出し（F1・F8）。純粋関数。
export const DOMAIN_IDS = ['keigo', 'bunpo', 'goi', 'imi', 'hyoki', 'kanji'];
export const FORMATS = ['choice', 'multi', 'truefalse', 'input', 'card'];
export const ORIGINS = ['kokuji', 'ai', 'user', 'weaknote'];
export const BACKUP_FORMAT = 'jkentei-backup';
export const BACKUP_VERSION = 1;

/** 1問の検証。問題があればエラーメッセージの配列を返す（空なら正常） */
export function validateQuestion(q) {
  const e = [];
  if (!q || typeof q !== 'object') return ['オブジェクトではありません'];
  if (!q.id || typeof q.id !== 'string') e.push('id がありません');
  if (!DOMAIN_IDS.includes(q.domain)) e.push(`domain が不正です: ${q.domain}`);
  if (!FORMATS.includes(q.format)) e.push(`format が不正です: ${q.format}`);
  if (!q.prompt) e.push('prompt（問題文）がありません');
  if (q.answer === undefined || q.answer === '') e.push('answer（正答）がありません');
  if (q.format === 'choice') {
    if (!Array.isArray(q.choices) || q.choices.length < 2) e.push('choices は2つ以上必要です');
    else if (!q.choices.includes(q.answer)) e.push('answer が choices に含まれていません');
    else if (new Set(q.choices).size !== q.choices.length) e.push('choices に重複があります');
  }
  if (q.format === 'multi') {
    const ans = answersOf(q);
    if (!Array.isArray(q.choices) || q.choices.length < 3) e.push('choices は3つ以上必要です');
    else if (new Set(q.choices).size !== q.choices.length) e.push('choices に重複があります');
    else if (ans.length < 2) e.push('二つ以上選ぶ問題の正答は2つ以上必要です（「|」区切り）');
    else if (!ans.every((a) => q.choices.includes(a))) e.push('正答が choices に含まれていません');
  }
  if (q.instruction !== undefined && typeof q.instruction !== 'string') e.push('instruction は文字列です');
  if (q.format === 'truefalse' && !['○', '×'].includes(q.answer)) e.push('正誤問題の answer は ○ か × です');
  if (q.origin && !ORIGINS.includes(q.origin)) e.push(`origin が不正です: ${q.origin}`);
  if (q.tags && !Array.isArray(q.tags)) e.push('tags は配列です');
  return e;
}

/** 二つ以上選ぶ問題（multi）の正答の配列。answers が無ければ answer を「|」で区切る */
export function answersOf(q) {
  if (Array.isArray(q.answers) && q.answers.length) return q.answers;
  return String(q.answer ?? '').split(/[|｜]/).map((x) => x.trim()).filter(Boolean);
}

/** 欠けている項目を既定値で埋める */
export function normalizeQuestion(q, now = new Date().toISOString()) {
  const out = {
    instruction: '',
    subcategory: '',
    choices: [],
    accept: [],
    explanation: '',
    source: '',
    tags: [],
    needs_review: q.origin === 'ai',
    origin: 'user',
    created_at: now,
    updated_at: now,
    ...q,
  };
  if (out.format === 'multi') {
    out.answers = answersOf(out);
    out.answer = out.answers.join('|');
  }
  return out;
}

// --- CSV ---
export function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = '';
  let i = 0;
  let quoted = false;
  text = text.replace(/^﻿/, '');
  while (i < text.length) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i += 2; continue; }
      if (c === '"') { quoted = false; i++; continue; }
      field += c; i++; continue;
    }
    if (c === '"') { quoted = true; i++; continue; }
    if (c === ',') { row.push(field); field = ''; i++; continue; }
    if (c === '\r') { i++; continue; }
    if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
    field += c; i++;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

export const CSV_COLUMNS = ['id', 'domain', 'subcategory', 'format', 'instruction', 'prompt', 'choices', 'answer', 'accept', 'explanation', 'source', 'tags', 'needs_review'];

/** CSV → 問題の配列。choices / accept / tags と、二つ選ぶ問題の answer は「|」区切り */
export function questionsFromCSV(text) {
  const [header, ...rows] = parseCSV(text);
  if (!header) return { questions: [], errors: ['空のファイルです'] };
  const idx = Object.fromEntries(header.map((h, i) => [h.trim(), i]));
  const list = (s) => (s ? s.split('|').map((x) => x.trim()).filter(Boolean) : []);
  const questions = [];
  const errors = [];
  rows.forEach((r, n) => {
    const v = (k) => (idx[k] === undefined ? '' : (r[idx[k]] ?? '').trim());
    const q = normalizeQuestion({
      id: v('id') || `csv-${Date.now().toString(36)}-${n}`,
      domain: v('domain'),
      subcategory: v('subcategory'),
      format: v('format') || 'choice',
      instruction: v('instruction'),
      prompt: v('prompt'),
      choices: list(v('choices')),
      answer: v('answer'),
      accept: list(v('accept')),
      explanation: v('explanation'),
      source: v('source'),
      tags: list(v('tags')),
      needs_review: ['1', 'true', 'TRUE', '要確認'].includes(v('needs_review')),
      origin: 'user',
    });
    const errs = validateQuestion(q);
    if (errs.length) errors.push(`${n + 2}行目: ${errs.join(' / ')}`);
    else questions.push(q);
  });
  return { questions, errors };
}

/** 問題集JSON（配列、または {questions:[...]}）→ 問題の配列 */
export function questionsFromJSON(text) {
  const data = JSON.parse(text);
  const arr = Array.isArray(data) ? data : data.questions;
  if (!Array.isArray(arr)) return { questions: [], errors: ['questions 配列が見つかりません'] };
  const questions = [];
  const errors = [];
  arr.forEach((raw, n) => {
    const q = normalizeQuestion(raw);
    const errs = validateQuestion(q);
    if (errs.length) errors.push(`${n + 1}件目 (${raw?.id ?? '?'}): ${errs.join(' / ')}`);
    else questions.push(q);
  });
  return { questions, errors };
}

export function makeBackup(stores, now = new Date().toISOString()) {
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: now, ...stores };
}

export function isBackup(data) {
  return data && data.format === BACKUP_FORMAT && Array.isArray(data.questions);
}

/**
 * 同梱問題（告示ベース）を端末のDBへ反映する。
 * 新しい問題は追加し、端末側で編集済み（updated_at が新しい）や要確認を外した問題は上書きしない。
 */
export function mergeBundled(existing, bundled) {
  const byId = new Map(existing.map((q) => [q.id, q]));
  const toPut = [];
  for (const b of bundled) {
    const cur = byId.get(b.id);
    if (!cur) toPut.push(b);
    else if (!cur.edited && cur.bundle_rev !== b.bundle_rev) toPut.push({ ...b, needs_review: cur.needs_review && b.needs_review });
  }
  return toPut;
}

// --- ルビ ---
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** ｜漢字《かんじ》 または 漢字《かんじ》 をルビにする（HTMLエスケープ済みで返す） */
export function renderRuby(text) {
  return esc(text)
    .replace(/[｜|]([^｜|《]+?)《([^》]+)》/g, '<ruby>$1<rt>$2</rt></ruby>')
    .replace(/([一-鿿々〆々〆ヶ]+)《([^》]+)》/g, '<ruby>$1<rt>$2</rt></ruby>');
}
export { esc };

/**
 * 問題文の表示用。ルビに加えて、本番の問題用紙と同じ記号を見分けやすくする。
 * - [[語]] … 傍線部（＿＿部分）。下線を引いて表示する
 * - （　）や（ ア ）… 答えを入れる空欄。色を付けて表示する
 */
export function renderText(text) {
  return renderRuby(text)
    .replace(/\[\[(.+?)\]\]/g, '<u class="bou">$1</u>')
    .replace(/（[　 ]*[ア-オ]?[　 ]*）/g, (m) => (m.length > 2 ? `<span class="blank">${m}</span>` : m));
}

/** 本番の問題用紙と同じ丸数字（①〜⑳） */
export const circled = (i) => String.fromCharCode(0x2460 + i);

/** 傍線部の記法を外した文（一覧の表示用） */
export const plainText = (text) => String(text ?? '').replace(/\[\[(.+?)\]\]/g, '$1');
