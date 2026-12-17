import { LedgerRecord } from '@/types';

type LedgerInput = Omit<LedgerRecord, 'balance'> & { balance?: number };

/**
 * 日付昇順（同日は登録順）に並べ替え、累積残高を計算する。
 * 引数の配列やオブジェクトは変更しない。
 */
export function recalculateLedgerBalances(records: LedgerInput[]): LedgerRecord[] {
  const sorted = [...records].sort(
    (a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt)
  );
  let balance = 0;
  return sorted.map((r) => {
    balance += r.income - r.expense;
    return { ...r, balance };
  });
}
