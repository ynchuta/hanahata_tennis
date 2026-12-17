/* 画面表示用の日付フォーマット */

const WEEKDAYS_JA = ['日', '月', '火', '水', '木', '金', '土'];

function parseYmd(dateStr: string): Date | null {
  const m = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** "2026-12-17" → "12月17日(木)" */
export function formatDateJa(dateStr: string): string {
  const d = parseYmd(dateStr);
  if (!d) return dateStr;
  return `${d.getMonth() + 1}月${d.getDate()}日(${WEEKDAYS_JA[d.getDay()]})`;
}

/** "2026-12-17" → "12/17(木)" */
export function formatDateShort(dateStr: string): string {
  const d = parseYmd(dateStr);
  if (!d) return dateStr;
  return `${d.getMonth() + 1}/${d.getDate()}(${WEEKDAYS_JA[d.getDay()]})`;
}
