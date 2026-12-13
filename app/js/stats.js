// 成績（F7）の集計。純粋関数。
import { addDays } from './srs.js';

export const DOMAINS = [
  { id: 'keigo', label: '敬語' },
  { id: 'bunpo', label: '文法' },
  { id: 'goi', label: '語彙' },
  { id: 'imi', label: '言葉の意味' },
  { id: 'hyoki', label: '表記' },
  { id: 'kanji', label: '漢字' },
];
export const DOMAIN_LABEL = Object.fromEntries(DOMAINS.map((d) => [d.id, d.label]));

const isCorrect = (a) => a.result === 'correct' || a.result === 'unsure';

/** 領域別の正答率（直近N問・累計）。answers は時刻順でなくてもよい */
export function domainAccuracy(answers, recentN = 50) {
  const sorted = [...answers].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  return DOMAINS.map(({ id, label }) => {
    const list = sorted.filter((a) => a.domain === id);
    const recent = list.slice(-recentN);
    const rate = (xs) => (xs.length ? xs.filter(isCorrect).length / xs.length : null);
    return { id, label, total: list.length, totalRate: rate(list), recent: recent.length, recentRate: rate(recent) };
  });
}

export function studySummary(answers, today) {
  const days = new Set(answers.map((a) => a.date));
  let streak = 0;
  let d = days.has(today) ? today : addDays(today, -1);
  while (days.has(d)) {
    streak++;
    d = addDays(d, -1);
  }
  return { studyDays: days.size, streak, todayCount: answers.filter((a) => a.date === today).length };
}

/** 間違いの多いタグ上位N */
export function topWrongTags(answers, n = 5) {
  const cnt = new Map();
  for (const a of answers) {
    if (a.result !== 'wrong') continue;
    for (const t of a.tags || []) cnt.set(t, (cnt.get(t) || 0) + 1);
  }
  return [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([tag, count]) => ({ tag, count }));
}
