import { MonthlyReportRow } from '@/types';

export interface MonthSummary {
  /** 立替合計（キャンセル・窓口精算を除く） */
  refundTotal: number;
  /** うち未返金の合計 */
  unpaidTotal: number;
  /** 未返金が残っている保護者の人数 */
  unpaidPeople: number;
  /** 窓口精算の合計（参考） */
  counterTotal: number;
  /** キャンセルを除く予約件数 */
  activeCount: number;
}

export function summarizeMonth(rows: MonthlyReportRow[]): MonthSummary {
  const summary: MonthSummary = { refundTotal: 0, unpaidTotal: 0, unpaidPeople: 0, counterTotal: 0, activeCount: 0 };
  for (const row of rows) {
    let personUnpaid = 0;
    for (const r of row.reservations) {
      if (r.status === 'cancelled') continue;
      summary.activeCount++;
      if (r.settlementStatus === '窓口精算') {
        summary.counterTotal += r.totalFee;
        continue;
      }
      summary.refundTotal += r.totalFee;
      if (r.settlementStatus !== '返金済' && r.settlementStatus !== '精算済') personUnpaid += r.totalFee;
    }
    summary.unpaidTotal += personUnpaid;
    if (personUnpaid > 0) summary.unpaidPeople++;
  }
  return summary;
}
