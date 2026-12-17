import { MonthlyReportRow, Reservation, SettlementStatus } from '@/types';

/**
 * 指定月（YYYY-MM）の予約を保護者ごとに集計する。
 * - キャンセル済みの予約は金額に含めない
 * - 窓口精算の予約は立替（返金）対象外
 * - 立替合計の多い順に並べる
 */
export function buildMonthlyReport(reservations: Reservation[], month: string): MonthlyReportRow[] {
  const inMonth = reservations.filter((r) => r.date.startsWith(month));

  const byReserver = new Map<string, Reservation[]>();
  for (const r of inMonth) {
    const list = byReserver.get(r.reserverName) ?? [];
    list.push(r);
    byReserver.set(r.reserverName, list);
  }

  const rows: MonthlyReportRow[] = Array.from(byReserver.entries()).map(([reserverName, list]) => {
    const refundList = list.filter((r) => r.status !== 'cancelled' && r.settlementStatus !== '窓口精算');
    const totalAmount = refundList.reduce((sum, r) => sum + r.totalFee, 0);
    const settlementStatus: SettlementStatus =
      refundList.length === 0 || refundList.every((r) => r.settlementStatus === '返金済' || r.settlementStatus === '精算済')
        ? '返金済'
        : '未返金';

    return {
      reserverName,
      totalAmount,
      settlementStatus,
      reservations: [...list].sort((a, b) => a.date.localeCompare(b.date)),
    };
  });

  return rows.sort((a, b) => b.totalAmount - a.totalAmount);
}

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
