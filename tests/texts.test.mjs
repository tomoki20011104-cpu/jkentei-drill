import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TEXTS, TEXT_CATEGORIES, findText, textsForQuestion, matchesRelated } from '../app/js/texts.js';
import { buildPractice, addDays } from '../app/js/srs.js';
import { DOMAINS } from '../app/js/stats.js';

const T = '2026-12-13';
const bundled = JSON.parse(readFileSync(new URL('../app/data/okurigana.json', import.meta.url), 'utf8')).questions;
const ai = JSON.parse(readFileSync(new URL('../import/ai-starter.json', import.meta.url), 'utf8'));
const allQuestions = [...bundled, ...(Array.isArray(ai) ? ai : ai.questions)];

test('テキスト: idが重複せず、分類・題・出典がそろっている', () => {
  const ids = TEXTS.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  const cats = new Set(TEXT_CATEGORIES.map((c) => c.id));
  for (const t of TEXTS) {
    assert.ok(cats.has(t.cat), `${t.id} の分類`);
    assert.ok(t.title && t.lead && t.body, `${t.id} の本文`);
    assert.ok(t.sources.length > 0, `${t.id} の出典`);
    for (const s of t.sources) assert.match(s.url, /^https:\/\/(www\.bunka\.go\.jp|www\.nihongokentei\.jp)\//, `${t.id} の出典は公的資料・公式`);
  }
  for (const c of TEXT_CATEGORIES) assert.ok(TEXTS.some((t) => t.cat === c.id), `${c.id} に記事がある`);
});

test('テキスト: 本文のタグの開き閉じが合っている', () => {
  for (const t of TEXTS) {
    for (const tag of ['p', 'ul', 'li', 'dl', 'dt', 'dd', 'table', 'tr', 'td', 'th', 'div', 'b', 'h3']) {
      const open = (t.body.match(new RegExp(`<${tag}[\\s>]`, 'g')) || []).length;
      const close = (t.body.match(new RegExp(`</${tag}>`, 'g')) || []).length;
      assert.equal(open, close, `${t.id} の <${tag}>`);
    }
  }
});

test('テキスト: 送り仮名は通則1〜7と付表、用語の記事がある', () => {
  for (const id of ['okuri-yogo', 'tsusoku1', 'tsusoku2', 'tsusoku3', 'tsusoku4', 'tsusoku5', 'tsusoku6', 'tsusoku7', 'fuhyo']) assert.ok(findText(id), id);
  for (const w of ['本則', '例外', '許容', '通則']) assert.ok(findText('okuri-yogo').body.includes(w), w);
});

test('テキスト: 関連問題の条件は、実在するタグ・領域を指している', () => {
  const domains = new Set(DOMAINS.map((d) => d.id));
  for (const t of TEXTS) {
    for (const rel of t.related) {
      if (rel.domain) assert.ok(domains.has(rel.domain), `${t.id}: ${rel.domain}`);
      assert.ok(allQuestions.some((q) => matchesRelated(q, rel)), `${t.id}: 「${rel.label}」に当たる問題がない`);
    }
  }
});

test('テキスト: 間違えた問題から読むべき記事を引ける', () => {
  assert.deepEqual(textsForQuestion({ domain: 'hyoki', tags: ['送り仮名', '通則2', '通則2 本則'] }).map((t) => t.id), ['tsusoku2']);
  assert.ok(textsForQuestion({ domain: 'hyoki', tags: ['送り仮名', '通則7', '通則7 本則', '一般に慣用が固定しているもの'] }).some((t) => t.id === 'tsusoku7'));
  assert.deepEqual(textsForQuestion({ domain: 'keigo', tags: ['二重敬語'] }).map((t) => t.id), ['keigo']);
  assert.deepEqual(textsForQuestion({ domain: 'keigo', tags: ['書状'] }).map((t) => t.id), ['keigo']);
  assert.deepEqual(textsForQuestion({ domain: 'imi', tags: ['慣用句'] }), []);
});

test('関連問題の出題: 条件に合う問題だけ、復習日・新しい問題を先に、残りで埋める', () => {
  const qs = [
    { id: 'a', domain: 'hyoki', tags: ['通則1'], created_at: '1', instruction: '選べ' },
    { id: 'b', domain: 'hyoki', tags: ['通則1'], created_at: '2' },
    { id: 'c', domain: 'hyoki', tags: ['通則1'], created_at: '3', instruction: '選べ' },
    { id: 'd', domain: 'hyoki', tags: ['通則2'], created_at: '0', instruction: '選べ' },
  ];
  // a は復習日がまだ先、c は今日が復習日、b は新しい問題
  const reviews = [
    { questionId: 'a', due: addDays(T, 5), stage: 1 },
    { questionId: 'c', due: T, stage: 1 },
  ];
  const match = (q) => q.tags.includes('通則1');
  assert.deepEqual(buildPractice(qs, reviews, T, match, { limit: 10 }).map((q) => q.id), ['c', 'b', 'a']);
  assert.deepEqual(buildPractice(qs, reviews, T, match, { limit: 10, exam: true }).map((q) => q.id), ['c', 'a']);
  assert.deepEqual(buildPractice(qs, reviews, T, match, { limit: 1 }).map((q) => q.id), ['c']);
});

test('オフライン: テキストのファイルを Service Worker が保存する', () => {
  const sw = readFileSync(new URL('../app/sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes("'./js/texts.js'"));
  const html = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('href="#text"'));
});
