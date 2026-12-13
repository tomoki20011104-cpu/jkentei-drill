// 間隔反復（F3）のロジック。DOMやIndexedDBに依存しない純粋関数だけを置く。
export const DEFAULT_INTERVALS = [1, 3, 7, 14, 30];

/** 端末のローカル日付を YYYY-MM-DD で返す */
export function todayStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return todayStr(new Date(y, m - 1, d + n));
}

export function diffDays(a, b) {
  const [y1, m1, d1] = a.split('-').map(Number);
  const [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

/**
 * 解答結果から次の復習予定を決める。
 * result: 'correct'（正解）| 'unsure'（正解したが自信なし）| 'wrong'（不正解）
 * - 正解: 段階を1つ進める（1→3→7→14→30日、最後は30日のまま）
 * - 自信なし: 段階を据え置く（新しい問題なら1日後）
 * - 不正解: 段階を最初に戻し、翌日に出す
 */
export function nextReview(prev, questionId, result, today, intervals = DEFAULT_INTERVALS) {
  let stage = prev ? prev.stage : -1;
  if (result === 'correct') stage = Math.min(stage + 1, intervals.length - 1);
  else if (result === 'unsure') stage = Math.max(stage, 0);
  else if (result === 'wrong') stage = 0;
  else throw new Error(`unknown result: ${result}`);
  return {
    questionId,
    stage,
    due: addDays(today, intervals[stage]),
    lastResult: result,
    lastAt: today,
    reps: (prev?.reps || 0) + 1,
    lapses: (prev?.lapses || 0) + (result === 'wrong' ? 1 : 0),
  };
}

/** 出題の絞り込み条件に合うか */
export function matchesFilter(q, { domain, tag, exam } = {}) {
  if (domain && q.domain !== domain) return false;
  // 本番形式のみ: 本番と同じ設問の指示文を持つ問題に絞る（自分で登録した弱点ノートは常に出す）
  if (exam && !q.instruction && q.origin !== 'weaknote') return false;
  if (tag && !(q.tags || []).includes(tag)) return false;
  return true;
}

/**
 * 「今日の復習」の出題キューを作る。
 * 順番: 復習日が来た問題（予定日の古い順）→ 新しい問題（弱点ノート優先、作成日順）
 */
export function buildQueue(questions, reviews, today, { limit = 10, domain, tag, exam } = {}) {
  const byId = reviews instanceof Map ? reviews : new Map(reviews.map((r) => [r.questionId, r]));
  const due = [];
  const fresh = [];
  for (const q of questions) {
    if (q.archived || !matchesFilter(q, { domain, tag, exam })) continue;
    const r = byId.get(q.id);
    if (r) {
      if (r.due <= today) due.push({ q, r });
    } else {
      fresh.push(q);
    }
  }
  due.sort((a, b) => (a.r.due < b.r.due ? -1 : a.r.due > b.r.due ? 1 : a.r.stage - b.r.stage));
  const originRank = (q) => (q.origin === 'weaknote' ? 0 : 1);
  fresh.sort(
    (a, b) =>
      originRank(a) - originRank(b) ||
      String(a.created_at).localeCompare(String(b.created_at)) ||
      String(a.id).localeCompare(String(b.id))
  );
  return [...due.map((x) => x.q), ...fresh].slice(0, limit);
}

export function countQueue(questions, reviews, today, filter = {}) {
  const byId = reviews instanceof Map ? reviews : new Map(reviews.map((r) => [r.questionId, r]));
  let due = 0;
  let fresh = 0;
  for (const q of questions) {
    if (q.archived || !matchesFilter(q, filter)) continue;
    const r = byId.get(q.id);
    if (!r) fresh++;
    else if (r.due <= today) due++;
  }
  return { due, fresh };
}

/** 入力問題の判定用に表記ゆれを吸収する（全角半角・空白） */
export function normalizeAnswer(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .replace(/[\s　]/g, '')
    .replace(/→|➡|⇒|->|>/g, '')
    .trim();
}

export function judge(q, given) {
  if (q.format === 'multi') {
    const want = (Array.isArray(q.answers) && q.answers.length ? q.answers : String(q.answer).split('|')).map(normalizeAnswer).sort();
    const got = (Array.isArray(given) ? given : String(given ?? '').split('|')).map(normalizeAnswer).filter(Boolean).sort();
    return want.length === got.length && want.every((x, i) => x === got[i]);
  }
  if (q.format === 'input') {
    const ok = [q.answer, ...(q.accept || [])].map(normalizeAnswer);
    return ok.includes(normalizeAnswer(given));
  }
  return normalizeAnswer(given) === normalizeAnswer(q.answer);
}

/**
 * テキスト画面の「関連問題を解く」用の出題キュー。
 * 条件に合う問題のうち、復習日が来た問題・新しい問題を先に、足りなければ残りを混ぜて limit 問にする。
 * match: 問題を受け取って true/false を返す関数
 */
export function buildPractice(questions, reviews, today, match, { limit = 10, exam = false, shuffle = (a) => a } = {}) {
  const pool = questions.filter((q) => !q.archived && match(q) && (!exam || q.instruction || q.origin === 'weaknote'));
  const first = buildQueue(pool, reviews, today, { limit });
  const used = new Set(first.map((q) => q.id));
  const rest = shuffle(pool.filter((q) => !used.has(q.id)));
  return [...first, ...rest].slice(0, limit);
}
