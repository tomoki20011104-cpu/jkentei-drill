// 画面と操作。ハッシュ（#home など）で画面を切り替える1ページのアプリ。
import * as db from './db.js';
import { DEFAULT_INTERVALS, todayStr, diffDays, nextReview, buildQueue, buildPractice, countQueue, judge } from './srs.js';
import { TEXTS, TEXT_CATEGORIES, findText, textsForQuestion, matchesRelated } from './texts.js';
import { DOMAINS, DOMAIN_LABEL, domainAccuracy, studySummary, topWrongTags } from './stats.js';
import {
  validateQuestion, normalizeQuestion, questionsFromCSV, questionsFromJSON, makeBackup, isBackup,
  mergeBundled, renderRuby, renderText, plainText, circled, answersOf, esc, FORMATS, CSV_COLUMNS,
} from './io.js';

const FORMAT_LABEL = { choice: '択一', multi: '二つ選ぶ', truefalse: '○×', input: '記述', card: 'カード' };
const view = document.getElementById('view');
const state = { session: null, filter: { domain: '', tag: '', exam: true } };

// ---------------------------------------------------------------- 共通
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 2200);
}

const h = (html) => { view.innerHTML = html; window.scrollTo(0, 0); };
const $ = (sel) => view.querySelector(sel);
const $$ = (sel) => [...view.querySelectorAll(sel)];
const pct = (x) => (x === null ? '—' : `${Math.round(x * 100)}%`);
const domainOptions = (selected, withAll = false) =>
  (withAll ? `<option value="">すべての領域</option>` : '') +
  DOMAINS.map((d) => `<option value="${d.id}" ${d.id === selected ? 'selected' : ''}>${d.label}</option>`).join('');

async function settings() {
  return {
    perSession: await db.getMeta('perSession', 10),
    intervals: await db.getMeta('intervals', DEFAULT_INTERVALS),
  };
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function download(name, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const readFile = (file) => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(r.result);
  r.onerror = () => rej(r.error);
  r.readAsText(file);
});

/** 2回押しで確定するボタン（確認ダイアログの代わり） */
function confirmButton(btn, label, action) {
  btn.addEventListener('click', async () => {
    if (btn.dataset.armed) { await action(); return; }
    btn.dataset.armed = '1';
    const orig = btn.textContent;
    btn.textContent = label;
    setTimeout(() => { delete btn.dataset.armed; btn.textContent = orig; }, 3000);
  });
}

// ---------------------------------------------------------------- 起動時: 同梱問題の反映
async function syncBundled() {
  try {
    const res = await fetch('data/okurigana.json');
    const bundle = await res.json();
    if ((await db.getMeta('bundleGenerated')) === bundle.generated) return;
    const existing = await db.getAll('questions');
    const toPut = mergeBundled(existing, bundle.questions);
    if (toPut.length) await db.putMany('questions', toPut);
    await db.setMeta('bundleGenerated', bundle.generated);
  } catch (e) {
    console.warn('同梱問題を読み込めませんでした', e);
  }
}

// ---------------------------------------------------------------- ホーム
async function renderHome() {
  const [questions, reviews, answers, s] = await Promise.all([db.getAll('questions'), db.getAll('reviews'), db.getAll('answers'), settings()]);
  const today = todayStr();
  const { due, fresh } = countQueue(questions, reviews, today, state.filter);
  const sum = studySummary(answers, today);
  const lastExport = await db.getMeta('lastExportAt');
  const needExport = answers.length > 0 && (!lastExport || diffDays(lastExport.slice(0, 10), today) >= 7);
  const tags = [...new Set(questions.flatMap((q) => q.tags || []))].sort();
  const n = Math.min(s.perSession, due + fresh);
  h(`
    <h1>日検1級ドリル</h1>
    ${needExport ? `<a class="banner" href="#data">${lastExport ? `最後の書き出しから${diffDays(lastExport.slice(0, 10), today)}日たちました。` : 'まだ一度も書き出していません。'}データ画面からバックアップしてください。</a>` : ''}
    <div class="grid2">
      <div class="card"><div class="muted">今日解いた数</div><div class="big">${sum.todayCount}</div></div>
      <div class="card"><div class="muted">連続日数</div><div class="big">${sum.streak}<small>日</small></div></div>
    </div>
    <div class="card">
      <div class="row"><span>復習日が来た問題 <b>${due}</b></span><span>新しい問題 <b>${fresh}</b></span></div>
      <details ${state.filter.domain || state.filter.tag ? 'open' : ''}>
        <summary class="muted">絞り込み（${state.filter.exam ? '本番形式のみ' : '学習用の問題も含む'}${state.filter.domain || state.filter.tag ? `・${DOMAIN_LABEL[state.filter.domain] || ''} ${esc(state.filter.tag)}` : ''}）</summary>
        <div class="grid2" style="margin-top:8px">
          <label>領域<select id="f-domain">${domainOptions(state.filter.domain, true)}</select></label>
          <label>タグ<input id="f-tag" list="tag-list" value="${esc(state.filter.tag)}" placeholder="例: 通則2"></label>
        </div>
        <label class="check" style="margin-top:8px"><input type="checkbox" id="f-exam" ${state.filter.exam ? 'checked' : ''}>本番と同じ形式の問題だけ出す</label>
        <p class="muted">外すと、送り仮名の通則の項目当てや書き取り・カードなどの学習用の問題も出ます。</p>
        <datalist id="tag-list">${tags.map((t) => `<option value="${esc(t)}">`).join('')}</datalist>
      </details>
    </div>
    <div class="spacer"></div>
    <div class="actions">
      <a class="btn block" href="#weak">弱点を登録する</a>
      <button class="primary xl block" id="start" ${n ? '' : 'disabled'}>${n ? `今日の復習を始める（${n}問）` : '今日の復習は終わりました'}</button>
    </div>
  `);
  $('#f-domain').addEventListener('change', (e) => { state.filter.domain = e.target.value; renderHome(); });
  $('#f-tag').addEventListener('change', (e) => { state.filter.tag = e.target.value.trim(); renderHome(); });
  $('#f-exam').addEventListener('change', async (e) => { state.filter.exam = e.target.checked; await db.setMeta('examOnly', state.filter.exam); renderHome(); });
  $('#start').addEventListener('click', () => startSession(questions, reviews, s));
}

// ---------------------------------------------------------------- 出題
function startSession(questions, reviews, s) {
  const queue = buildQueue(questions, reviews, todayStr(), { limit: s.perSession, ...state.filter });
  if (!queue.length) return toast('出題できる問題がありません');
  state.session = { queue, i: 0, results: [], reviews: new Map(reviews.map((r) => [r.questionId, r])), intervals: s.intervals };
  location.hash = '#quiz';
}

function renderQuiz() {
  const s = state.session;
  if (!s) { location.hash = '#home'; return; }
  document.body.classList.add('quiz-mode');
  if (s.i >= s.queue.length) return renderResult();
  const q = s.queue[s.i];
  const head = `
    <div class="quiz-head"><a href="#home" class="muted">中断</a><span>${s.i + 1} / ${s.queue.length}</span><span>${DOMAIN_LABEL[q.domain]}${q.subcategory ? `・${esc(q.subcategory)}` : ''}</span></div>
    <div class="progress"><i style="width:${(s.i / s.queue.length) * 100}%"></i></div>
    <div class="card">
      ${q.instruction ? `<div class="instruction">${renderText(q.instruction)}</div>` : ''}
      <div class="prompt">${renderText(q.prompt)}</div>
    </div>`;
  let body = '';
  if (q.format === 'choice' || q.format === 'multi') {
    // 本番の問題用紙と同じく①〜④の番号を振る。並びは毎回入れ替えて、位置で覚えないようにする
    s.order = shuffle(q.choices);
    body = `<div class="choices">${s.order.map((c, i) => `<button data-v="${esc(c)}"><span class="num">${circled(i)}</span><span>${renderText(c)}</span></button>`).join('')}</div>`;
    if (q.format === 'multi') body += `<div class="actions" style="margin-top:10px"><button class="primary block xl" id="multi-ok" disabled>二つ選んで答える</button></div>`;
  } else if (q.format === 'truefalse') {
    body = `<div class="tf"><button data-v="○">○</button><button data-v="×">×</button></div>`;
  } else if (q.format === 'input') {
    body = `<form id="inp" class="actions"><input id="ans" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${q.subcategory?.includes('誤字') ? '誤→正' : '答えを入力'}"><button class="primary block">答える</button></form>`;
  } else {
    body = `<div class="actions"><button class="primary block xl" id="flip">裏を見る</button></div>`;
  }
  h(`${head}<div class="spacer"></div><div id="answer-area">${body}</div>`);

  if (q.format === 'choice' || q.format === 'truefalse') {
    $$('[data-v]').forEach((b) => b.addEventListener('click', () => answered(q, b.dataset.v)));
  } else if (q.format === 'multi') {
    const need = answersOf(q).length;
    const okBtn = $('#multi-ok');
    okBtn.textContent = `${need}つ選んで答える`;
    $$('[data-v]').forEach((b) => b.addEventListener('click', () => {
      b.classList.toggle('picked');
      okBtn.disabled = $$('[data-v].picked').length !== need;
    }));
    okBtn.addEventListener('click', () => {
      const picked = $$('[data-v].picked').map((b) => b.dataset.v);
      okBtn.parentElement.hidden = true;
      answered(q, picked);
    });
  } else if (q.format === 'input') {
    $('#inp').addEventListener('submit', (e) => { e.preventDefault(); answered(q, $('#ans').value); });
  } else {
    $('#flip').addEventListener('click', () => showCardBack(q));
  }
}

function sourceLine(q) {
  return `<p class="muted">${q.needs_review ? '<span class="badge warn">要確認</span> ' : ''}${esc(q.source || '')}</p>`;
}

/** 正答の表示。択一・二つ選ぶ問題は本番と同じく番号を添える */
function answerLabel(q) {
  const order = state.session?.order || q.choices || [];
  const withNum = (a) => { const i = order.indexOf(a); return `${i >= 0 ? circled(i) + ' ' : ''}${renderText(a)}`; };
  if (q.format === 'multi') return answersOf(q).map(withNum).join('　');
  if (q.format === 'choice') return withNum(q.answer);
  return renderText(q.answer);
}

function answered(q, given) {
  const ok = judge(q, given);
  const rights = q.format === 'multi' ? answersOf(q) : [q.answer];
  const picked = Array.isArray(given) ? given : [given];
  $$('[data-v]').forEach((b) => {
    b.disabled = true;
    b.classList.toggle('picked', false);
    if (rights.includes(b.dataset.v)) b.classList.add('correct');
    else if (picked.includes(b.dataset.v)) b.classList.add('wrong');
  });
  if (Array.isArray(given)) given = given.join('|');
  $('#answer-area').insertAdjacentHTML('beforeend', `
    <div class="feedback ${ok ? 'ok' : 'ng'}">
      <div class="verdict">${ok ? '○ 正解' : '× 不正解'}</div>
      ${ok ? '' : `<p>正答: <b>${answerLabel(q)}</b>${q.format === 'input' && given ? `（あなたの答え: ${esc(given)}）` : ''}</p>`}
      ${q.explanation ? `<div class="explain">${renderRuby(q.explanation)}</div>` : ''}
      ${sourceLine(q)}
    </div>
    <div class="actions" style="margin-top:10px">
      ${ok ? '<button class="block" id="unsure">正解したが自信なし</button>' : ''}
      <button class="primary block xl" id="next">次へ</button>
    </div>`);
  const form = $('#inp');
  if (form) form.querySelectorAll('input,button').forEach((x) => (x.disabled = true));
  $('#next').addEventListener('click', () => commit(q, ok ? 'correct' : 'wrong', given));
  $('#unsure')?.addEventListener('click', () => commit(q, 'unsure', given));
  $('#next').scrollIntoView({ block: 'end', behavior: 'smooth' });
}

function showCardBack(q) {
  $('#answer-area').innerHTML = `
    <div class="feedback">
      <div class="card-back">${renderRuby(q.answer)}</div>
      ${q.explanation ? `<div class="explain">${renderRuby(q.explanation)}</div>` : ''}
      ${sourceLine(q)}
    </div>
    <div class="actions" style="margin-top:10px">
      <button class="block" data-r="wrong">思い出せなかった</button>
      <button class="block" data-r="unsure">思い出せたが自信なし</button>
      <button class="primary block xl" data-r="correct">思い出せた</button>
    </div>`;
  $$('[data-r]').forEach((b) => b.addEventListener('click', () => commit(q, b.dataset.r, '')));
}

async function commit(q, result, given) {
  const s = state.session;
  const today = todayStr();
  const review = nextReview(s.reviews.get(q.id), q.id, result, today, s.intervals);
  s.reviews.set(q.id, review);
  await db.recordAnswer(
    { questionId: q.id, domain: q.domain, tags: q.tags || [], result, given: String(given ?? ''), at: new Date().toISOString(), date: today },
    review
  );
  s.results.push({ q, result, due: review.due });
  s.i++;
  renderQuiz();
}

function renderResult() {
  const s = state.session;
  const ok = s.results.filter((r) => r.result !== 'wrong').length;
  h(`
    <h1>おつかれさまでした</h1>
    <div class="card"><div class="big">${ok} / ${s.results.length}</div><div class="muted">正解（自信なしを含む）</div></div>
    <h2>間違えた問題</h2>
    <ul class="list">${s.results.filter((r) => r.result === 'wrong').map((r) => `<li class="card"><div class="clip">${renderText(r.q.prompt)}</div><div>正答: ${renderText(r.q.format === 'multi' ? answersOf(r.q).join('・') : r.q.answer)}</div>${textLinks(r.q)}</li>`).join('') || '<li class="muted">ありません</li>'}</ul>
    <div class="spacer"></div>
    <div class="actions"><button class="primary block xl" id="home">ホームへ</button></div>`);
  $('#home').addEventListener('click', () => { state.session = null; location.hash = '#home'; });
}

/** 間違えた問題から、読むとよいテキストへのリンク */
function textLinks(q) {
  const ts = textsForQuestion(q).slice(0, 2);
  return ts.length ? `<div class="muted">テキストで確認: ${ts.map((t) => `<a href="#text/${t.id}">${esc(t.title)}</a>`).join('、')}</div>` : '';
}

// ---------------------------------------------------------------- テキスト（解説）
async function renderTexts() {
  h(`
    <h1>テキスト</h1>
    <p class="muted">検定の前提や用語を、公的資料に沿って解説します。オフラインでも読めます。初めての人は上から順に。</p>
    ${TEXT_CATEGORIES.map((c) => `
      <h2>${esc(c.label)}</h2>
      <ul class="list">${TEXTS.filter((t) => t.cat === c.id).map((t) => `
        <li class="card"><a href="#text/${t.id}"><div class="text-title">${esc(t.title)}</div><div class="muted">${esc(t.lead)}</div></a></li>`).join('')}
      </ul>`).join('')}`);
}

async function renderArticle(id) {
  const t = findText(id);
  if (!t) { location.hash = '#text'; return; }
  const [questions, reviews, s] = await Promise.all([db.getAll('questions'), db.getAll('reviews'), settings()]);
  const rels = t.related.map((rel) => {
    const hits = questions.filter((q) => !q.archived && matchesRelated(q, rel));
    return { rel, all: hits.length, exam: hits.filter((q) => q.instruction || q.origin === 'weaknote').length };
  });
  const i = TEXTS.indexOf(t);
  const prev = TEXTS[i - 1];
  const next = TEXTS[i + 1];
  h(`
    <div class="quiz-head"><a href="#text" class="muted">‹ テキスト一覧</a><span>${esc(TEXT_CATEGORIES.find((c) => c.id === t.cat)?.label || '')}</span></div>
    <h1>${esc(t.title)}</h1>
    <p class="muted">${esc(t.lead)}</p>
    <article class="card text-body">${t.body}</article>
    ${rels.length ? `
      <div class="card">
        <h2>関連する問題を解く</h2>
        ${rels.map((r, k) => `
          <div class="rel">
            <div>${esc(r.rel.label)} <span class="muted">${r.all}問</span></div>
            <div class="row">
              ${r.exam ? `<button class="primary" data-k="${k}" data-exam="1">本番形式（${r.exam}問）</button>` : ''}
              ${r.all > r.exam ? `<button data-k="${k}" data-exam="">${r.exam ? '学習用も含む' : '解く'}（${r.all}問）</button>` : ''}
              ${r.all ? '' : '<span class="muted">まだ問題がありません（AI作成の問題はデータ画面から取り込めます）</span>'}
            </div>
          </div>`).join('')}
        <p class="muted">1回に${s.perSession}問ずつ出します。復習日が来た問題と新しい問題を先に出します。</p>
      </div>` : ''}
    <div class="card">
      <h2>出典</h2>
      <ul class="sources">${t.sources.map((x) => `<li><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title)}</a></li>`).join('')}</ul>
      <p class="muted">2026年12月13日に確認。出典を開くには通信が必要です。</p>
    </div>
    <div class="row text-nav">
      ${prev ? `<a class="btn" href="#text/${prev.id}">‹ ${esc(prev.title)}</a>` : ''}
      ${next ? `<a class="btn" href="#text/${next.id}">${esc(next.title)} ›</a>` : ''}
    </div>`);
  $$('[data-k]').forEach((b) => b.addEventListener('click', () => {
    const rel = t.related[Number(b.dataset.k)];
    const queue = buildPractice(questions, reviews, todayStr(), (q) => matchesRelated(q, rel), { limit: s.perSession, exam: !!b.dataset.exam, shuffle });
    if (!queue.length) return toast('出題できる問題がありません');
    state.session = { queue, i: 0, results: [], reviews: new Map(reviews.map((x) => [x.questionId, x])), intervals: s.intervals };
    location.hash = '#quiz';
  }));
}

// ---------------------------------------------------------------- 弱点ノート（F2）
async function renderWeak() {
  const lastDomain = await db.getMeta('weakDomain', 'hyoki');
  const lastBook = await db.getMeta('weakBook', '');
  const recent = (await db.getAll('questions')).filter((q) => q.origin === 'weaknote').sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 5);
  h(`
    <h1>弱点を登録</h1>
    <form id="weak" class="actions">
      <label>語・問題<textarea id="w-prompt" required placeholder="例: 要点を「おさえる」"></textarea></label>
      <div class="grid2">
        <label>正答<input id="w-answer" required placeholder="押さえる"></label>
        <label>自分の誤答<input id="w-wrong" placeholder="抑える"></label>
      </div>
      <label>領域<select id="w-domain">${domainOptions(lastDomain)}</select></label>
      <label>メモ<input id="w-memo" placeholder="覚え方・使い分けなど"></label>
      <div class="grid2">
        <label>テキスト名<input id="w-book" value="${esc(lastBook)}"></label>
        <label>ページ<input id="w-page" inputmode="numeric"></label>
      </div>
      <button class="primary block xl">登録する</button>
    </form>
    <h2>最近の登録</h2>
    <ul class="list">${recent.map((q) => `<li class="card"><a href="#edit/${encodeURIComponent(q.id)}"><div class="clip">${renderRuby(plainText(q.prompt))}</div><div class="muted">${DOMAIN_LABEL[q.domain]}・正答 ${esc(q.answer)}</div></a></li>`).join('') || '<li class="muted">まだありません</li>'}</ul>`);
  $('#weak').addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = (id) => $(id).value.trim();
    const answer = v('#w-answer');
    const wrong = v('#w-wrong');
    const book = v('#w-book');
    const page = v('#w-page');
    const memo = v('#w-memo');
    const useChoice = wrong && wrong !== answer;
    const q = normalizeQuestion({
      id: `weak-${Date.now().toString(36)}`,
      domain: $('#w-domain').value,
      subcategory: '弱点ノート',
      format: useChoice ? 'choice' : 'card',
      prompt: v('#w-prompt'),
      choices: useChoice ? [answer, wrong] : [],
      answer,
      explanation: [wrong && `前回の誤答: ${wrong}`, memo].filter(Boolean).join('\n'),
      source: [book, page && `p.${page}`].filter(Boolean).join(' '),
      tags: ['弱点ノート'],
      origin: 'weaknote',
      needs_review: false,
      weak: { my_answer: wrong, memo, book, page },
    });
    const errs = validateQuestion(q);
    if (errs.length) return toast(errs[0]);
    await db.put('questions', q);
    await db.setMeta('weakDomain', q.domain);
    await db.setMeta('weakBook', book);
    toast('登録しました');
    renderWeak();
  });
}

// ---------------------------------------------------------------- 問題一覧・編集（F1）
const listState = { kw: '', domain: '', review: false };

async function renderList() {
  const all = await db.getAll('questions');
  const kw = listState.kw.toLowerCase();
  const hits = all
    .filter((q) => !listState.domain || q.domain === listState.domain)
    .filter((q) => !listState.review || q.needs_review)
    .filter((q) => !kw || [q.instruction, q.prompt, q.answer, q.explanation, q.subcategory, ...(q.tags || []), ...(q.choices || [])].join('\n').toLowerCase().includes(kw))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const shown = hits.slice(0, 100);
  const reviewCount = hits.filter((q) => q.needs_review).length;
  h(`
    <h1>問題 <small class="muted">${all.length}問</small></h1>
    <div class="card actions">
      <input id="kw" type="search" placeholder="キーワード" value="${esc(listState.kw)}">
      <div class="grid2">
        <select id="dm">${domainOptions(listState.domain, true)}</select>
        <label class="check"><input type="checkbox" id="rv" ${listState.review ? 'checked' : ''}>要確認のみ</label>
      </div>
    </div>
    <div class="row"><a class="btn primary" href="#edit/new">新しい問題を追加</a>
      ${reviewCount ? `<button id="clear-review">表示中の要確認${reviewCount}問を外す</button>` : ''}</div>
    <p class="muted">${hits.length}件${hits.length > shown.length ? `（先頭${shown.length}件を表示）` : ''}</p>
    <ul class="list">${shown.map((q) => `
      <li class="card"><a href="#edit/${encodeURIComponent(q.id)}">
        <div class="clip">${renderRuby(plainText(q.prompt))}</div>
        <div class="row muted"><span>${DOMAIN_LABEL[q.domain]}</span><span>${FORMAT_LABEL[q.format]}</span><span>${esc(q.subcategory || '')}</span>${q.needs_review ? '<span class="badge warn">要確認</span>' : ''}</div>
      </a></li>`).join('')}</ul>`);
  $('#kw').addEventListener('change', (e) => { listState.kw = e.target.value; renderList(); });
  $('#dm').addEventListener('change', (e) => { listState.domain = e.target.value; renderList(); });
  $('#rv').addEventListener('change', (e) => { listState.review = e.target.checked; renderList(); });
  const btn = $('#clear-review');
  if (btn) confirmButton(btn, 'もう一度押すと確定します', async () => {
    const now = new Date().toISOString();
    await db.putMany('questions', hits.filter((q) => q.needs_review).map((q) => ({ ...q, needs_review: false, edited: true, updated_at: now })));
    toast('要確認を外しました');
    renderList();
  });
}

async function renderEdit(id) {
  const isNew = id === 'new';
  const q = isNew ? normalizeQuestion({ id: `user-${Date.now().toString(36)}`, domain: 'hyoki', format: 'choice', prompt: '', answer: '' }) : await db.get('questions', id);
  if (!q) { h('<p>問題が見つかりません</p>'); return; }
  const lines = (a) => esc((a || []).join('\n'));
  h(`
    <h1>${isNew ? '問題を追加' : '問題を編集'}</h1>
    <form id="ed" class="actions">
      <p class="muted">ID: ${esc(q.id)}　種別: ${esc(q.origin)}</p>
      <div class="grid2">
        <label>領域<select id="e-domain">${domainOptions(q.domain)}</select></label>
        <label>形式<select id="e-format">${FORMATS.map((f) => `<option value="${f}" ${f === q.format ? 'selected' : ''}>${FORMAT_LABEL[f]}</option>`).join('')}</select></label>
      </div>
      <label>小分類<input id="e-sub" value="${esc(q.subcategory)}" placeholder="例: 送り仮名・通則2"></label>
      <label>設問の指示文（本番の「〜番号で答えてください。」にあたる文。空なら学習用の問題として扱う）<textarea id="e-inst">${esc(q.instruction || '')}</textarea></label>
      <label>問題文（ルビは ｜漢字《かんじ》、傍線部は [[語]]、空欄は （　））<textarea id="e-prompt" required>${esc(q.prompt)}</textarea></label>
      <label>選択肢（1行に1つ。択一・二つ選ぶ問題のとき）<textarea id="e-choices">${lines(q.choices)}</textarea></label>
      <label>正答（○×は ○ か ×。二つ選ぶ問題は「|」で区切る）<input id="e-answer" value="${esc(q.answer)}" required></label>
      <label>別解（入力問題で正解にする表記。1行に1つ）<textarea id="e-accept">${lines(q.accept)}</textarea></label>
      <label>解説<textarea id="e-exp">${esc(q.explanation)}</textarea></label>
      <label>出典<input id="e-src" value="${esc(q.source)}"></label>
      <label>タグ（空白区切り）<input id="e-tags" value="${esc((q.tags || []).join(' '))}"></label>
      <label class="check"><input type="checkbox" id="e-review" ${q.needs_review ? 'checked' : ''}>要確認（根拠資料で確かめたら外す）</label>
      <p id="e-err" class="muted" style="color:var(--ng)"></p>
      <button class="primary block xl">保存する</button>
      ${isNew ? '' : '<button type="button" id="e-del" class="block">削除する</button>'}
    </form>`);
  const splitLines = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean);
  $('#ed').addEventListener('submit', async (e) => {
    e.preventDefault();
    const next = {
      ...q,
      domain: $('#e-domain').value,
      format: $('#e-format').value,
      instruction: $('#e-inst').value.trim(),
      subcategory: $('#e-sub').value.trim(),
      prompt: $('#e-prompt').value.trim(),
      choices: splitLines($('#e-choices').value),
      answer: $('#e-answer').value.trim(),
      accept: splitLines($('#e-accept').value),
      explanation: $('#e-exp').value.trim(),
      source: $('#e-src').value.trim(),
      tags: $('#e-tags').value.split(/[\s,、]+/).filter(Boolean),
      needs_review: $('#e-review').checked,
      edited: true,
      updated_at: new Date().toISOString(),
    };
    if (next.format !== 'choice' && next.format !== 'multi') next.choices = [];
    next.answers = next.format === 'multi' ? answersOf({ answer: next.answer }) : undefined;
    const errs = validateQuestion(next);
    if (errs.length) { $('#e-err').textContent = errs.join(' / '); return; }
    await db.put('questions', next);
    toast('保存しました');
    history.back();
  });
  const delBtn = $('#e-del');
  if (delBtn) confirmButton(delBtn, 'もう一度押すと削除します', async () => {
    await db.del('questions', q.id);
    await db.del('reviews', q.id);
    toast('削除しました');
    history.back();
  });
}

// ---------------------------------------------------------------- 成績（F7）
async function renderStats() {
  const answers = await db.getAll('answers');
  const acc = domainAccuracy(answers, 50);
  const sum = studySummary(answers, todayStr());
  const tags = topWrongTags(answers, 5);
  h(`
    <h1>成績</h1>
    <div class="grid2">
      <div class="card"><div class="muted">学習した日数</div><div class="big">${sum.studyDays}</div></div>
      <div class="card"><div class="muted">連続日数</div><div class="big">${sum.streak}</div></div>
    </div>
    <div class="card">
      <h2>領域別の正答率</h2>
      <table><thead><tr><th>領域</th><th>直近50問</th><th>累計</th><th>解答数</th></tr></thead>
      <tbody>${acc.map((a) => `<tr><td>${a.label}</td><td>${pct(a.recentRate)}</td><td>${pct(a.totalRate)}</td><td>${a.total}</td></tr>`).join('')}</tbody></table>
      <p class="muted">「自信なし」も正解として数えます。1級の目安は総合80%程度以上、準1級は70%程度以上。</p>
    </div>
    <div class="card">
      <h2>間違いの多いタグ</h2>
      <ol>${tags.map((t) => `<li>${esc(t.tag)}（${t.count}回）</li>`).join('') || '<li class="muted">まだありません</li>'}</ol>
    </div>`);
}

// ---------------------------------------------------------------- データ（F8）
async function renderData() {
  const s = await settings();
  const lastExport = await db.getMeta('lastExportAt');
  h(`
    <h1>データ</h1>
    <div class="card actions">
      <h2>バックアップ</h2>
      <p class="muted">最後の書き出し: ${lastExport ? new Date(lastExport).toLocaleString('ja-JP') : 'まだありません'}</p>
      <button class="primary block" id="export">JSONで書き出す</button>
      <label>バックアップから復元（端末のデータを置き換えます）<input type="file" id="restore" accept=".json,application/json"></label>
    </div>
    <div class="card actions">
      <h2>問題の取り込み</h2>
      <p class="muted">CSVまたはJSONの問題を追加します。同じIDの問題は上書きします。</p>
      <input type="file" id="import" accept=".json,.csv,application/json,text/csv">
      <button class="block" id="csv-tpl">CSVのひな形を書き出す</button>
      <p id="import-msg" class="explain"></p>
    </div>
    <div class="card actions">
      <h2>設定</h2>
      <label>1回の問題数<input id="per" type="number" min="1" max="100" value="${s.perSession}"></label>
      <label>復習の間隔（日、カンマ区切り）<input id="iv" value="${s.intervals.join(',')}"></label>
      <button class="block" id="save-settings">設定を保存</button>
    </div>
    <p class="muted">データはこの端末の中（IndexedDB）にだけ保存され、外部へは送信しません。</p>`);

  $('#export').addEventListener('click', async () => {
    const stores = {};
    for (const name of db.STORES) stores[name] = await db.getAll(name);
    const now = new Date().toISOString();
    download(`jkentei-backup-${todayStr()}.json`, JSON.stringify(makeBackup(stores, now)));
    await db.setMeta('lastExportAt', now);
    toast('書き出しました');
    renderData();
  });

  $('#restore').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await readFile(file));
      if (!isBackup(data)) throw new Error('このアプリのバックアップファイルではありません');
      await db.replaceAll(data);
      toast(`復元しました（問題${data.questions.length}・解答${(data.answers || []).length}）`);
      renderData();
    } catch (err) {
      toast(`復元できませんでした: ${err.message}`);
    }
  });

  $('#import').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const text = await readFile(file);
    let result;
    try {
      result = file.name.toLowerCase().endsWith('.csv') ? questionsFromCSV(text) : questionsFromJSON(text);
    } catch (err) {
      $('#import-msg').textContent = `読み込めませんでした: ${err.message}`;
      return;
    }
    if (result.questions.length) await db.putMany('questions', result.questions);
    $('#import-msg').textContent = `${result.questions.length}問を取り込みました。` + (result.errors.length ? `\n取り込めなかった行:\n${result.errors.slice(0, 20).join('\n')}` : '');
    e.target.value = '';
  });

  $('#csv-tpl').addEventListener('click', () => {
    const sample = ['user-001', 'imi', '慣用句', 'choice', '「気が置けない」の本来の意味は？', '遠慮がいらない|油断できない|落ち着かない', '遠慮がいらない', '', '打ち解けられる間柄のこと', '自作', '慣用句|弱点', '1'];
    const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
    download('jkentei-questions-template.csv', '﻿' + [CSV_COLUMNS.join(','), sample.map(q).join(',')].join('\r\n') + '\r\n', 'text/csv');
  });

  $('#save-settings').addEventListener('click', async () => {
    const per = Math.max(1, Math.min(100, parseInt($('#per').value, 10) || 10));
    const iv = $('#iv').value.split(/[,\s、]+/).map(Number).filter((x) => Number.isInteger(x) && x > 0);
    if (!iv.length) return toast('間隔の書き方を確かめてください');
    await db.setMeta('perSession', per);
    await db.setMeta('intervals', iv);
    toast('保存しました');
  });
}

// ---------------------------------------------------------------- ルーター
async function route() {
  const [name, arg] = (location.hash.slice(1) || 'home').split('/');
  document.body.classList.toggle('quiz-mode', name === 'quiz');
  document.querySelectorAll('nav.tabs a').forEach((a) => a.classList.toggle('active', a.dataset.tab === name));
  if (name !== 'quiz' && state.session && state.session.i >= state.session.queue.length) state.session = null;
  try {
    if (name === 'quiz') renderQuiz();
    else if (name === 'text') await (arg ? renderArticle(decodeURIComponent(arg)) : renderTexts());
    else if (name === 'weak') await renderWeak();
    else if (name === 'list') await renderList();
    else if (name === 'edit') await renderEdit(decodeURIComponent(arg || 'new'));
    else if (name === 'stats') await renderStats();
    else if (name === 'data') await renderData();
    else await renderHome();
  } catch (e) {
    console.error(e);
    h(`<p>エラーが起きました: ${esc(e.message)}</p>`);
  }
}

window.addEventListener('hashchange', route);

(async function boot() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch((e) => console.warn(e));
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  await syncBundled();
  state.filter.exam = await db.getMeta('examOnly', true);
  route();
})();
