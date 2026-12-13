import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nextReview, buildQueue, addDays, judge, countQueue } from '../app/js/srs.js';
import { domainAccuracy, studySummary, topWrongTags } from '../app/js/stats.js';
import { validateQuestion, questionsFromCSV, questionsFromJSON, mergeBundled, renderRuby, renderText, plainText, circled, parseCSV } from '../app/js/io.js';

const T = '2026-12-13';

test('正解するたびに 1→3→7→14→30日 と延び、30日で止まる', () => {
  let r;
  const dues = [];
  for (let i = 0; i < 6; i++) { r = nextReview(r, 'q', 'correct', T); dues.push(r.due); }
  assert.deepEqual(dues, [1, 3, 7, 14, 30, 30].map((n) => addDays(T, n)));
});

test('不正解なら翌日に戻る', () => {
  let r = nextReview(undefined, 'q', 'correct', T);
  r = nextReview(r, 'q', 'correct', T);
  r = nextReview(r, 'q', 'wrong', T);
  assert.equal(r.due, addDays(T, 1));
  assert.equal(r.lapses, 1);
  r = nextReview(r, 'q', 'correct', T);
  assert.equal(r.due, addDays(T, 3));
});

test('自信なしは間隔を延ばさない', () => {
  let r = nextReview(undefined, 'q', 'unsure', T);
  assert.equal(r.due, addDays(T, 1));
  r = nextReview(r, 'q', 'correct', T);
  r = nextReview(r, 'q', 'unsure', T);
  assert.equal(r.due, addDays(T, 3));
});

test('今日の復習: 復習日が来た問題 → 新しい問題（弱点ノート優先）の順', () => {
  const qs = [
    { id: 'new1', domain: 'hyoki', created_at: '1', tags: [] },
    { id: 'weak', domain: 'goi', created_at: '9', origin: 'weaknote', tags: [] },
    { id: 'due_old', domain: 'hyoki', created_at: '0', tags: ['送り仮名'] },
    { id: 'due_new', domain: 'keigo', created_at: '0', tags: [] },
    { id: 'future', domain: 'hyoki', created_at: '0', tags: [] },
  ];
  const rv = [
    { questionId: 'due_new', due: T, stage: 0 },
    { questionId: 'due_old', due: addDays(T, -3), stage: 1 },
    { questionId: 'future', due: addDays(T, 1), stage: 0 },
  ];
  assert.deepEqual(buildQueue(qs, rv, T, { limit: 10 }).map((q) => q.id), ['due_old', 'due_new', 'weak', 'new1']);
  assert.deepEqual(buildQueue(qs, rv, T, { limit: 2 }).map((q) => q.id), ['due_old', 'due_new']);
  assert.deepEqual(buildQueue(qs, rv, T, { domain: 'hyoki' }).map((q) => q.id), ['due_old', 'new1']);
  assert.deepEqual(buildQueue(qs, rv, T, { tag: '送り仮名' }).map((q) => q.id), ['due_old']);
  assert.deepEqual(countQueue(qs, rv, T), { due: 2, fresh: 2 });
});

test('受け入れ基準: 不正解にした問題が翌日の今日の復習に出る', () => {
  const qs = [{ id: 'a', domain: 'hyoki', tags: [] }];
  const r = nextReview(undefined, 'a', 'wrong', T);
  assert.equal(buildQueue(qs, [r], T).length, 0);
  assert.deepEqual(buildQueue(qs, [r], addDays(T, 1)).map((q) => q.id), ['a']);
});

test('入力問題は全角半角と空白、別解を吸収して判定する', () => {
  const q = { format: 'input', answer: '著しい', accept: ['いちじるしい'] };
  assert.ok(judge(q, ' 著しい　'));
  assert.ok(judge(q, 'いちじるしい'));
  assert.ok(!judge(q, '著るしい'));
});

test('領域別正答率・連続日数・間違いの多いタグ', () => {
  const a = [
    { domain: 'keigo', result: 'correct', at: '1', date: T, tags: ['x'] },
    { domain: 'keigo', result: 'wrong', at: '2', date: T, tags: ['x', 'y'] },
    { domain: 'keigo', result: 'unsure', at: '3', date: addDays(T, -1), tags: [] },
    { domain: 'goi', result: 'wrong', at: '4', date: addDays(T, -3), tags: ['x'] },
  ];
  const k = domainAccuracy(a).find((d) => d.id === 'keigo');
  assert.equal(k.total, 3);
  assert.equal(Math.round(k.totalRate * 100), 67);
  assert.deepEqual(studySummary(a, T), { studyDays: 3, streak: 2, todayCount: 2 });
  assert.deepEqual(topWrongTags(a), [{ tag: 'x', count: 2 }, { tag: 'y', count: 1 }]);
});

test('CSVの取り込み（引用符・改行・|区切り）', () => {
  const csv = '﻿id,domain,format,prompt,choices,answer,tags,needs_review\r\nu1,imi,choice,"「役不足」の意味は？\n（本来）","軽すぎる|重すぎる",軽すぎる,慣用句|弱点,1\r\nu2,xx,choice,p,a|b,a,,\r\n';
  const { questions, errors } = questionsFromCSV(csv);
  assert.equal(questions.length, 1);
  assert.equal(questions[0].prompt, '「役不足」の意味は？\n（本来）');
  assert.deepEqual(questions[0].tags, ['慣用句', '弱点']);
  assert.equal(questions[0].needs_review, true);
  assert.equal(errors.length, 1);
  assert.deepEqual(parseCSV('a,"b,""c"""\n'), [['a', 'b,"c"']]);
});

test('ルビ記法とHTMLエスケープ', () => {
  assert.equal(renderRuby('｜相殺《そうさい》する'), '<ruby>相殺<rt>そうさい</rt></ruby>する');
  assert.equal(renderRuby('漢字《かんじ》'), '<ruby>漢字<rt>かんじ</rt></ruby>');
  assert.equal(renderRuby('<b>'), '&lt;b&gt;');
});

test('同梱問題の反映: 編集した問題は上書きしない', () => {
  const existing = [{ id: 'a', bundle_rev: '1', edited: true }, { id: 'b', bundle_rev: '1', needs_review: false }];
  const bundled = [{ id: 'a', bundle_rev: '2' }, { id: 'b', bundle_rev: '2', needs_review: true }, { id: 'c', bundle_rev: '1' }];
  const out = mergeBundled(existing, bundled);
  assert.deepEqual(out.map((q) => q.id), ['b', 'c']);
  assert.equal(out[0].needs_review, false);
});

for (const [name, path] of [['同梱の送り仮名問題', '../app/data/okurigana.json'], ['AI作成の想定問題', '../import/ai-starter.json']]) {
  test(`${name}がすべて検証を通り、IDが重複しない`, () => {
    const text = readFileSync(new URL(path, import.meta.url), 'utf8');
    const { questions, errors } = questionsFromJSON(text);
    assert.deepEqual(errors, []);
    assert.equal(new Set(questions.map((q) => q.id)).size, questions.length);
    for (const q of questions) {
      assert.deepEqual(validateQuestion(q), [], q.id);
      assert.ok(q.needs_review === true, `${q.id} は要確認であるべき`);
    }
  });
}

test('二つ選ぶ問題: 正答の二つをそろえたときだけ正解', () => {
  const q = { format: 'multi', choices: ['a', 'b', 'c', 'd'], answers: ['a', 'c'], answer: 'a|c' };
  assert.ok(judge(q, ['c', 'a']));
  assert.ok(!judge(q, ['a']));
  assert.ok(!judge(q, ['a', 'b']));
  assert.ok(!judge(q, ['a', 'b', 'c']));
  assert.deepEqual(validateQuestion({ id: 'x', domain: 'bunpo', format: 'multi', prompt: 'p', choices: ['a', 'b', 'c', 'd'], answer: 'a|e' }), ['正答が choices に含まれていません']);
  const csv = questionsFromCSV('id,domain,format,instruction,prompt,choices,answer\nm1,bunpo,multi,二つ選ぶ,p,a|b|c|d,a|d\n');
  assert.deepEqual(csv.errors, []);
  assert.deepEqual(csv.questions[0].answers, ['a', 'd']);
  assert.equal(csv.questions[0].instruction, '二つ選ぶ');
});

test('誤字訂正の答えは「誤→正」の矢印の書き方を問わない', () => {
  const q = { format: 'input', answer: '対→体', accept: [] };
  for (const a of ['対→体', '対➡体', '対->体', '対 体', '対体']) assert.ok(judge(q, a), a);
  assert.ok(!judge(q, '体'));
});

test('傍線部 [[ ]] と空欄（　）の表示', () => {
  assert.equal(renderText('契約に[[瑕疵]]がある'), '契約に<u class="bou">瑕疵</u>がある');
  assert.equal(renderText('席を外して（　　）。'), '席を外して<span class="blank">（　　）</span>。');
  assert.equal(renderText('（取引先に）'), '（取引先に）');
  assert.equal(plainText('[[瑕疵]]'), '瑕疵');
  assert.equal(circled(0) + circled(3), '①④');
});

test('本番形式のみの絞り込み: 指示文のある問題と弱点ノートだけ出す', () => {
  const qs = [
    { id: 'exam', domain: 'goi', instruction: '番号で答えてください。', tags: [] },
    { id: 'study', domain: 'goi', instruction: '', tags: [] },
    { id: 'weak', domain: 'goi', origin: 'weaknote', tags: [] },
  ];
  assert.deepEqual(buildQueue(qs, [], T, { exam: true }).map((q) => q.id).sort(), ['exam', 'weak']);
  assert.equal(buildQueue(qs, [], T, { exam: false }).length, 3);
});

test('本番形式の問題: 択一は4択、二つ選ぶ問題は4つから2つ', () => {
  for (const path of ['../app/data/okurigana.json', '../import/ai-starter.json']) {
    const { questions } = questionsFromJSON(readFileSync(new URL(path, import.meta.url), 'utf8'));
    for (const q of questions.filter((x) => x.instruction)) {
      if (q.format === 'choice') assert.equal(q.choices.length, 4, q.id);
      if (q.format === 'multi') { assert.equal(q.choices.length, 4, q.id); assert.equal(q.answers.length, 2, q.id); }
      if (/＿＿部分/.test(q.instruction)) assert.match(q.prompt, /\[\[.+\]\]/, `${q.id} に傍線部がない`);
      if (/（　　）に入る|（　　）の部分/.test(q.instruction)) assert.match(q.prompt, /（　　）/, `${q.id} に空欄がない`);
    }
  }
  const ai = JSON.parse(readFileSync(new URL('../import/ai-starter.json', import.meta.url), 'utf8')).questions;
  assert.ok(ai.every((q) => q.instruction), 'AI作成の問題はすべて本番形式');
});
