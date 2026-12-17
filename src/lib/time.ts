/** "9:5" や "18:00:00" を "09:05" / "18:00" に揃える。解釈できない場合は元の文字列を返す */
export function formatTime(timeStr: string | undefined): string {
  if (!timeStr) return '';
  const parts = timeStr.trim().split(':');
  if (parts.length >= 2) {
    return `${parts[0].padStart(2, '0')}:${parts[1].padStart(2, '0')}`;
  }
  return timeStr;
}

/** "2026/6/8"・"2026-06-08"・"2026-06-08T00:00:00Z" などを "2026-06-08" に揃える。解釈できなければ null */
export function normalizeDate(value: string | undefined): string | null {
  if (!value) return null;
  const m = value.trim().match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  if (!m) return null;
  const [, y, mo, d] = m;
  const month = Number(mo);
  const day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** ローカルタイムゾーンでの YYYY-MM-DD */
export function toLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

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
