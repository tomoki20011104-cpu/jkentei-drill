// 告示データ（okurigana-data.mjs）から、アプリに同梱する送り仮名問題（F4の素材にもなる）を生成する。
// 使い方: node tools/build-okurigana.mjs  → app/data/okurigana.json
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { RULES, SINGLE, COMPOUND } from './okurigana-data.mjs';

const HIRA = /^[ぁ-ゟ]*$/;
const SOURCE_URL = 'https://www.bunka.go.jp/kokugo_nihongo/sisaku/joho/joho/kijun/naikaku/okurikana/index.html';
const BASE_TIME = Date.parse('2026-12-13T00:00:00Z');

// 本番（日本語検定1級）の設問の言い回しに合わせた指示文。これを持つ問題が「本番形式」になる
export const INST_CHOICE = '＿＿部分を漢字と送り仮名で書いたものとして、最も適切なものを選んで、番号で答えてください。（「送り仮名の付け方」の本則による。例外の語は示された形で答える）';
export const INST_TF = '＿＿部分の表記が、「送り仮名の付け方」の本則（例外の語は示された形）に合っている場合には○を、合っていない場合には×を選んでください。';

/** 本番形式の○×問題。半分ほどは正しい形、残りは誤りの形を見せる */
function tfItem(id, base, w, r, wrongs, key, explanation) {
  const showRight = !wrongs.length || hash(key + 'tf') % 2 === 0;
  const shown = showRight ? w : wrongs[hash(key + 'w') % wrongs.length];
  return {
    id,
    ...base,
    format: 'truefalse',
    instruction: INST_TF,
    prompt: `[[${shown}]]（${r}）`,
    answer: showRight ? '○' : '×',
    explanation: `${showRight ? '適切。' : `適切でない。本則どおりの表記は「${w}」。`}\n${explanation}`,
  };
}

export function hash(s) {
  let h = 2166136261;
  for (const ch of s) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0;
  return h;
}

/** 表記を「漢字部分」と「送り仮名」に分ける（単独の語のみ） */
export function split(w, r) {
  const m = w.match(/^([^ぁ-ゟ]+)([ぁ-ゟ]*)$/);
  if (!m) throw new Error(`分割できません: ${w}`);
  const [, kanji, okuri] = m;
  if (!r.endsWith(okuri)) throw new Error(`読みと送り仮名が合いません: ${w} ${r}`);
  const kr = r.slice(0, r.length - okuri.length);
  if (!kr) throw new Error(`漢字部分の読みが空です: ${w}`);
  return { kanji, okuri, kr };
}

/** 送り仮名の境目を前後にずらした誤りの候補 */
export function singleDistractors(w, r, exclude, { noun = false } = {}) {
  const { kanji, okuri, kr } = split(w, r);
  const c = [];
  // 漢字の読みの一部を送り仮名側に出した形（送りすぎ）。読み全部を送る形は不自然なので使わない
  const longer = (k) => (k < kr.length ? kanji + kr.slice(-k) + okuri : null);
  // 送り仮名を前から削った形（送り不足）。送り仮名が無くなる形は名詞のときだけ使う
  const shorter = (k) => (k < okuri.length || (k === okuri.length && noun) ? kanji + okuri.slice(k) : null);
  for (const x of [longer(1), shorter(1), longer(2), shorter(2), shorter(3)]) {
    if (x && x !== w && !exclude.has(x) && !c.includes(x)) c.push(x);
  }
  return c.slice(0, 3);
}

/** 複合語の、各部分に送り仮名を付ける/付けない組み合わせ */
export function compoundVariants(parts) {
  let out = [''];
  for (const [k, , o] of parts) {
    out = o ? out.flatMap((p) => [p + k + o, p + k]) : out.map((p) => p + k);
  }
  return out;
}

const LABELS = ['通則1 本則', '通則1 例外', '通則1 許容', '通則2 本則', '通則3 例外', '通則4 本則', '通則4 例外', '通則5 本則', '通則5 例外', '通則6 本則', '通則7 本則', '付表 本則'];
const FAMILY = { 通則1: 'v', 通則2: 'v', 通則3: 'n', 通則4: 'n', 通則5: 'a', 通則6: 'c', 通則7: 'c', 付表: 'c' };
const labelText = (l) => l.replace(' 本則', l.startsWith('通則7') || l.startsWith('付表') ? '' : ' 本則');

function classifyChoices(correct, seed) {
  const fam = FAMILY[correct.split(' ')[0]];
  const rest = LABELS.filter((l) => l !== correct)
    .map((l) => ({ l, k: (FAMILY[l.split(' ')[0]] === fam ? 0 : 1) * 1e10 + (hash(l + seed) % 1e9) }))
    .sort((a, b) => a.k - b.k)
    .slice(0, 3)
    .map((x) => x.l);
  return order([correct, ...rest], seed).map(labelText);
}

const order = (arr, seed) => [...arr].sort((a, b) => hash(a + seed) - hash(b + seed));

function explain({ w, r, rule, kind, sub, base, allow }) {
  const R = RULES[rule];
  let s = `${w}（${r}）は「送り仮名の付け方」${rule}の${kind === '本則' && (rule === '通則7' || rule === '付表') ? '' : kind}${sub ? `「${sub}」` : ''}に挙がっている語。`;
  if (base) s += `含まれている語〔${base}〕の送り仮名の付け方による。`;
  s += `\n【${rule}・${R.title}】${R[kind] || R['本則']}`;
  if (allow?.length) s += `\n許容: ${allow.join('、')} とも書ける（本則は ${w}）。`;
  return s;
}

export function build() {
  const out = [];
  const correctForms = new Set();
  const allowForms = new Set();
  for (const g of SINGLE) for (const [w, , o] of g.words) { correctForms.add(w); (o?.allow || []).forEach((a) => allowForms.add(a)); }
  for (const g of COMPOUND) for (const x of g.words) { correctForms.add(x.w); (x.allow || []).forEach((a) => allowForms.add(a)); }
  const exclude = new Set([...correctForms, ...allowForms]);

  const common = (rule, kind, sub) => ({
    domain: 'hyoki',
    subcategory: `送り仮名・${rule}`,
    source: `内閣告示「送り仮名の付け方」${rule}`,
    tags: ['送り仮名', rule, `${rule} ${kind}`, ...(sub ? [sub.replace(/^\(\d\) /, '')] : [])],
    origin: 'kokuji',
    needs_review: true,
  });

  for (const g of SINGLE) {
    for (const [w, r, opt = {}] of g.words) {
      const meta = { w, r, rule: g.rule, kind: g.kind, sub: g.sub, base: opt.base, allow: opt.allow };
      const explanation = explain(meta);
      const key = `${w}-${r}`;
      const ds = singleDistractors(w, r, exclude, { noun: ['通則3', '通則4', '付表'].includes(g.rule) || w.length === 1 });
      if (ds.length >= 1) {
        // 選択肢が4つそろう語は本番と同じ4択、そろわない語は学習用の問題にする
        const exam = ds.length >= 3;
        out.push({
          id: `oku-${key}-choice`,
          ...common(g.rule, g.kind, g.sub),
          format: 'choice',
          ...(exam ? { instruction: INST_CHOICE } : {}),
          prompt: exam ? `[[${r}]]` : `「${r}」を、「送り仮名の付け方」の本則（例外の語は示された形）どおりに書いたものはどれ？`,
          choices: order([w, ...ds], key),
          answer: w,
          explanation,
        });
        out.push(tfItem(`oku-${key}-tf`, common(g.rule, g.kind, g.sub), w, r, ds, key, explanation));
      }
      const label = `${g.rule} ${g.kind}`;
      out.push({
        id: `oku-${key}-rule`,
        ...common(g.rule, g.kind, g.sub),
        format: 'choice',
        prompt: `「${w}」（${r}）は、「送り仮名の付け方」のどの項目に例として挙がっている語？`,
        choices: classifyChoices(label, key),
        answer: labelText(label),
        explanation,
      });
      if ((g.rule === '通則1' || g.rule === '通則2') && split(w, r).okuri) {
        out.push({
          id: `oku-${key}-input`,
          ...common(g.rule, g.kind, g.sub),
          format: 'input',
          prompt: `「${r}」を漢字と送り仮名で書こう（漢字は「${split(w, r).kanji}」）。本則（例外の語は示された形）で答える。`,
          answer: w,
          accept: [],
          explanation,
        });
      }
    }
  }

  for (const g of COMPOUND) {
    for (const x of g.words) {
      const rule = x.rule || g.rule;
      const kind = g.kind;
      const sub = x.rule ? '送り仮名を付ける語' : g.sub;
      const explanation = explain({ w: x.w, r: x.r, rule, kind, sub, allow: x.allow });
      const variants = compoundVariants(x.parts);
      if (!variants.includes(x.w)) throw new Error(`正答が組み合わせに含まれません: ${x.w} ${variants}`);
      const key = `${x.w}-${x.r}`;
      const wrong = variants.filter((v) => v !== x.w);
      if (variants.length >= 3) {
        const ds = rule === '通則7' ? wrong : wrong.filter((v) => !allowForms.has(v)).concat(wrong.filter((v) => allowForms.has(v)));
        const exam = ds.length >= 3;
        out.push({
          id: `oku-${key}-choice`,
          ...common(rule, kind, sub),
          format: 'choice',
          ...(exam ? { instruction: INST_CHOICE } : {}),
          prompt: exam ? `[[${x.r}]]` : `「${x.r}」を、「送り仮名の付け方」の本則どおりに書いたものはどれ？`,
          choices: order([x.w, ...ds.slice(0, 3)], key),
          answer: x.w,
          explanation,
        });
        // 許容の形は「合っていない」とは言えないので、○×の誤りの形には使わない
        out.push(tfItem(`oku-${key}-tf`, common(rule, kind, sub), x.w, x.r, ds.filter((v) => !allowForms.has(v)), key, explanation));
      } else {
        out.push({
          id: `oku-${key}-tf`,
          ...common(rule, kind, sub),
          format: 'truefalse',
          instruction: INST_TF,
          prompt: `[[${wrong[0]}]]（${x.r}）`,
          answer: '×',
          explanation: `適切でない。本則どおりの表記は「${x.w}」。\n${explanation}`,
        });
      }
      out.push({
        id: `oku-${key}-rule`,
        ...common(rule, kind, sub),
        format: 'choice',
        prompt: `「${x.w}」（${x.r}）は、「送り仮名の付け方」のどの項目に例として挙がっている語？`,
        choices: classifyChoices(`${rule} ${kind}`, key),
        answer: labelText(`${rule} ${kind}`),
        explanation,
      });
    }
  }

  for (const [rule, R] of Object.entries(RULES)) {
    for (const kind of ['本則', '例外', '許容', '注意']) {
      if (!R[kind]) continue;
      out.push({
        id: `oku-card-${rule}-${kind}`,
        ...common(rule, kind),
        format: 'card',
        prompt: `「送り仮名の付け方」${rule}（${R.title}）の${kind}は？`,
        answer: R[kind],
        explanation: '',
      });
    }
  }

  // 新しい問題の出題順が通則ごとに固まらないよう、作成日時を混ぜて振る
  const shuffled = order(out.map((q) => q.id), 'created');
  const rank = new Map(shuffled.map((id, i) => [id, i]));
  return out.map((q) => {
    const created_at = new Date(BASE_TIME + rank.get(q.id) * 1000).toISOString();
    const body = { ...q, created_at, updated_at: created_at };
    return { ...body, bundle_rev: hash(JSON.stringify(body)).toString(36) };
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const qs = build();
  const target = new URL('../app/data/okurigana.json', import.meta.url);
  writeFileSync(target, JSON.stringify({ name: '送り仮名（内閣告示ベース）', source_url: SOURCE_URL, generated: new Date().toISOString(), questions: qs }, null, 1) + '\n');
  const by = {};
  for (const q of qs) by[q.format] = (by[q.format] || 0) + 1;
  console.log(`${qs.length}問を書き出しました`, by);
}
