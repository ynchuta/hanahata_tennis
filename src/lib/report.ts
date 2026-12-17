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
