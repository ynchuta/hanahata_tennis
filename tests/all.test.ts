import { test, describe } from 'node:test';
import assert from 'node:assert';

import { calculateFees } from '../src/lib/calculator';
import { Facility } from '../src/types';
import { LocalRepository, ReservationInput } from '../src/lib/local/repository';
import { createMemoryStore } from '../src/lib/local/store';
import { createBackup, parseBackup, shouldRemindBackup, BackupFormatError } from '../src/lib/local/backup';
import { parseCsv } from '../src/lib/local/csv';
import { importFromSheetsCsv, detectSheetKind, SheetsImportError } from '../src/lib/local/sheetsImport';
import { normalizeDate, formatDateJa, formatDateShort } from '../src/lib/time';
import { summarizeMonth } from '../src/lib/report';

const hibaru: Facility = {
  id: '1',
  name: '桧原運動公園',
  adultRatePerHour: 1000,
  childRatePerHour: 500,
  lightRatePerHour: 300,
  allowChildRate: true,
};

const hakatamori: Facility = {
  id: '2',
  name: '博多の森',
  adultRatePerHour: 1200,
  childRatePerHour: 1200,
  lightRatePerHour: 400,
  allowChildRate: false,
};

/** テストごとに空の端末保存領域を用意する（ファイルには一切書き込まない） */
function newRepo(now = () => new Date('2026-06-01T00:00:00Z')) {
  return new LocalRepository(createMemoryStore(), now);
}

async function repoWithFacility() {
  const repo = newRepo();
  const { id: _id, ...rest } = hibaru;
  void _id;
  const facility = await repo.addFacility(rest);
  return { repo, facility };
}

function reservationInput(facilityId: string, overrides: Partial<ReservationInput> = {}): ReservationInput {
  return {
    date: '2026-06-18',
    facilityId,
    reserverName: '保護者A',
    courtStartTime: '18:00',
    courtEndTime: '20:00',
    lightHours: 1,
    feeType: '子供',
    memo: '',
    settlementStatus: '未返金',
    status: 'active',
    ...overrides,
  };
}

describe('テニス部ナイター費精算管理システム テストスイート', () => {

  describe('料金計算ロジック検証', () => {
    
    test('テストケース[正常系]: 桧原運動公園で子供料金、コート2時間、照明1時間の場合の計算', () => {
      const result = calculateFees({
        facility: hibaru,
        feeType: '子供',
        courtStartTime: '18:00',
        courtEndTime: '20:00',
        lightHours: 1,  // 1時間単位に変更
      });
      // コート: 500円/時 × 2時間 = 1000円
      // 照明: 300円/時 × 1時間 = 300円
      // 合計: 1300円
      assert.strictEqual(result.appliedFeeType, '子供');
      assert.strictEqual(result.courtFee, 1000);
      assert.strictEqual(result.lightFee, 300);
      assert.strictEqual(result.totalFee, 1300);
    });

    test('テストケース[計算精度]: 1時間10分（70分）の利用における端数処理（切り上げ）の検証', () => {
      const result = calculateFees({
        facility: hibaru,
        feeType: '大人',
        courtStartTime: '18:00',
        courtEndTime: '19:10',
        lightHours: 0,
      });
      // 計算: (70 / 60) * 1000 = 1166.66... 円 → 切り上げて 1167円
      assert.strictEqual(result.totalFee, 1167);
    });

    test('テストケース[制約]: 博多の森を選択した際の子供料金無効化（大人料金の強制適用）検証', () => {
      const result = calculateFees({
        facility: hakatamori,
        feeType: '子供',
        courtStartTime: '18:00',
        courtEndTime: '19:00',
        lightHours: 0,
      });
      // 博多の森は allowChildRate が false のため大人料金 (1200円) が強制適用される
      assert.strictEqual(result.appliedFeeType, '大人');
      assert.strictEqual(result.totalFee, 1200);
    });

    test('テストケース[照明1時間単位]: 照明2時間分が正しく計算されるか', () => {
      const result = calculateFees({
        facility: hibaru,
        feeType: '大人',
        courtStartTime: '18:00',
        courtEndTime: '19:00',
        lightHours: 2,
      });
      // コート: 1000円 + 照明: 300×2 = 600円 = 合計1600円
      assert.strictEqual(result.lightFee, 600);
      assert.strictEqual(result.totalFee, 1600);
    });
  });


  describe('端末保存（予約）', () => {
    test('同じ日に複数の予約を登録しても個別に保存される', async () => {
      const { repo, facility } = await repoWithFacility();
      await repo.addReservation(reservationInput(facility.id, { reserverName: '保護者A' }));
      await repo.addReservation(reservationInput(facility.id, { reserverName: '保護者B', memo: 'コートA使用' }));
      const list = await repo.getReservations();
      assert.strictEqual(list.length, 2);
      const b = list.find((r) => r.reserverName === '保護者B');
      assert.strictEqual(b?.memo, 'コートA使用');
      assert.strictEqual(b?.facilityName, '桧原運動公園');
      assert.strictEqual(b?.totalFee, 1300);
    });

    test('施設の単価を変更しても、登録済みの予約の金額は変わらない', async () => {
      const { repo, facility } = await repoWithFacility();
      const r = await repo.addReservation(reservationInput(facility.id));
      await repo.updateFacility(facility.id, { childRatePerHour: 800 });
      const after = (await repo.getReservations()).find((x) => x.id === r.id);
      assert.strictEqual(after?.totalFee, 1300);

      // 予約を編集した場合は、編集時点の単価で計算し直す
      const edited = await repo.updateReservation(r.id, reservationInput(facility.id));
      assert.strictEqual(edited?.totalFee, 800 * 2 + 300);
    });

    test('施設を削除しても予約の施設名と金額は残る', async () => {
      const { repo, facility } = await repoWithFacility();
      await repo.addReservation(reservationInput(facility.id));
      await repo.deleteFacility(facility.id);
      const [r] = await repo.getReservations();
      assert.strictEqual(r.facilityName, '桧原運動公園');
      assert.strictEqual(r.totalFee, 1300);
    });

    test('返金ステータス・キャンセル・削除', async () => {
      const { repo, facility } = await repoWithFacility();
      const r = await repo.addReservation(reservationInput(facility.id));
      assert.strictEqual((await repo.updateSettlementStatus(r.id, '返金済'))?.settlementStatus, '返金済');
      assert.strictEqual((await repo.updateCancelStatus(r.id, 'cancelled'))?.status, 'cancelled');
      assert.strictEqual(await repo.deleteReservation(r.id), true);
      assert.strictEqual((await repo.getReservations()).length, 0);
      assert.strictEqual(await repo.updateSettlementStatus('missing', '返金済'), null);
    });
  });

  describe('月次レポート', () => {
    test('キャンセルと窓口精算は返金額に含めず、一括返金は窓口精算を変更しない', async () => {
      const { repo, facility } = await repoWithFacility();
      await repo.addReservation(reservationInput(facility.id, { date: '2026-06-01' }));
      await repo.addReservation(reservationInput(facility.id, { date: '2026-06-02', settlementStatus: '窓口精算' }));
      const cancelled = await repo.addReservation(reservationInput(facility.id, { date: '2026-06-03' }));
      await repo.updateCancelStatus(cancelled.id, 'cancelled');
      await repo.addReservation(reservationInput(facility.id, { date: '2026-07-01' }));

      const [row] = await repo.getMonthlyReport('2026-06');
      assert.strictEqual(row.totalAmount, 1300);
      assert.strictEqual(row.settlementStatus, '未返金');
      assert.strictEqual(row.reservations.length, 3);

      const summary = summarizeMonth(await repo.getMonthlyReport('2026-06'));
      assert.deepStrictEqual(summary, { refundTotal: 1300, unpaidTotal: 1300, unpaidPeople: 1, counterTotal: 1300, activeCount: 2 });

      const count = await repo.updateSettlementByReserverMonth('2026-06', '保護者A', '返金済');
      assert.strictEqual(count, 1);
      const [after] = await repo.getMonthlyReport('2026-06');
      assert.strictEqual(after.settlementStatus, '返金済');
      const statuses = after.reservations.map((r) => r.settlementStatus).sort();
      assert.deepStrictEqual(statuses, ['未返金', '窓口精算', '返金済'].sort());
    });
  });

  describe('マスタ管理', () => {
    test('施設の追加・編集・削除、同名の施設は登録できない', async () => {
      const { repo, facility } = await repoWithFacility();
      await assert.rejects(() => repo.addFacility({ ...hibaru, name: '桧原運動公園' }));
      const updated = await repo.updateFacility(facility.id, { name: '桧原運動公園（改）', lightRatePerHour: 400 });
      assert.strictEqual(updated?.lightRatePerHour, 400);
      assert.strictEqual(await repo.deleteFacility(facility.id), true);
      assert.strictEqual((await repo.getFacilities()).length, 0);
    });

    test('保護者の追加・削除、同名は登録できない', async () => {
      const repo = newRepo();
      const r = await repo.addReserver(' 山田 ');
      assert.strictEqual(r.name, '山田');
      await assert.rejects(() => repo.addReserver('山田'));
      assert.strictEqual(await repo.deleteReserver(r.id), true);
    });

    test('会計分類は初回に既定値が用意され、追加・削除できる', async () => {
      const repo = newRepo();
      assert.deepStrictEqual((await repo.getCategories()).map((c) => c.name), ['雑費', 'その他']);
      const c = await repo.addCategory('施設利用料');
      await assert.rejects(() => repo.addCategory('施設利用料'));
      assert.strictEqual(await repo.deleteCategory(c.id), true);
      assert.strictEqual((await repo.getCategories()).length, 2);
    });
  });

  describe('会計', () => {
    test('順不同で入力しても日付順に残高が計算され、編集・削除で再計算される', async () => {
      const repo = newRepo();
      const base = { description: 'x', category: '雑費' };
      await repo.addLedgerRecord({ ...base, date: '2026-06-20', income: 0, expense: 300 });
      const first = await repo.addLedgerRecord({ ...base, date: '2026-06-01', income: 1000, expense: 0 });
      await repo.addLedgerRecord({ ...base, date: '2026-06-10', income: 0, expense: 200 });

      let list = await repo.getLedgerRecords();
      assert.deepStrictEqual(list.map((r) => r.balance), [1000, 800, 500]);

      await repo.updateLedgerRecord(first.id, { ...base, date: '2026-06-01', income: 2000, expense: 0 });
      list = await repo.getLedgerRecords();
      assert.deepStrictEqual(list.map((r) => r.balance), [2000, 1800, 1500]);

      await repo.deleteLedgerRecord(first.id);
      list = await repo.getLedgerRecords();
      assert.deepStrictEqual(list.map((r) => r.balance), [-200, -500]);
    });

    test('摘要が空の会計データは保存できない', async () => {
      const repo = newRepo();
      await assert.rejects(() => repo.addLedgerRecord({ date: '2026-06-01', description: ' ', income: 1, expense: 0, category: '雑費' }));
    });
  });

  describe('バックアップ（書き出し・読み込み）', () => {
    test('書き出したバックアップを別の端末に読み込むと同じデータになる', async () => {
      const { repo, facility } = await repoWithFacility();
      await repo.addReserver('保護者A');
      await repo.addReservation(reservationInput(facility.id));
      await repo.addLedgerRecord({ date: '2026-06-01', description: '会費', income: 5000, expense: 0, category: 'その他' });
      await repo.saveSunsetSettings({ showOnCalendar: false });

      const text = JSON.stringify(createBackup(await repo.exportAll()));
      const other = newRepo();
      await other.replaceAll(parseBackup(text).data);
      const plain = (v: unknown) => JSON.parse(JSON.stringify(v));
      assert.deepStrictEqual(plain(await other.exportAll()), plain(await repo.exportAll()));
    });

    test('不正なファイルは読み込まない', () => {
      assert.throws(() => parseBackup('not json'), BackupFormatError);
      assert.throws(() => parseBackup(JSON.stringify({ app: 'other' })), BackupFormatError);
      const broken = createBackup({
        facilities: [], reservers: [], ledger: [], categories: [],
        sunsetSettings: { showOnCalendar: true, locationName: '', latitude: 0, longitude: 0, twilightType: 'civil' },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        reservations: [{ id: 'x' } as any],
      });
      assert.throws(() => parseBackup(JSON.stringify(broken)), BackupFormatError);
    });

    test('バックアップ催促の判定', () => {
      const now = new Date('2026-06-30T00:00:00Z');
      assert.strictEqual(shouldRemindBackup({}, now), false);
      assert.strictEqual(shouldRemindBackup({ lastModifiedAt: '2026-06-29T00:00:00Z' }, now), true);
      assert.strictEqual(shouldRemindBackup({ lastModifiedAt: '2026-06-01T00:00:00Z', lastExportedAt: '2026-06-02T00:00:00Z' }, now), false);
      assert.strictEqual(shouldRemindBackup({ lastModifiedAt: '2026-06-29T00:00:00Z', lastExportedAt: '2026-06-25T00:00:00Z' }, now), false);
      assert.strictEqual(shouldRemindBackup({ lastModifiedAt: '2026-06-29T00:00:00Z', lastExportedAt: '2026-06-01T00:00:00Z' }, now), true);
    });

    test('データを変更すると最終更新日時が記録され、書き出し日時も記録できる', async () => {
      const repo = newRepo();
      assert.deepStrictEqual(await repo.getMeta(), {});
      await repo.addReserver('A');
      assert.ok((await repo.getMeta()).lastModifiedAt);
      assert.ok((await repo.markExported()).lastExportedAt);
    });
  });

  describe('スプレッドシート（CSV）からの取り込み', () => {
    test('CSV の解析（引用符・改行・BOM）', () => {
      const rows = parseCsv('\uFEFFa,"b,c","d""e"\r\n1,"複数\n行",3\n\n');
      assert.deepStrictEqual(rows, [['a', 'b,c', 'd"e'], ['1', '複数\n行', '3']]);
    });

    test('日付の表記ゆれを揃える', () => {
      assert.strictEqual(normalizeDate('2026/6/8'), '2026-06-08');
      assert.strictEqual(normalizeDate('2026-06-08T00:00:00Z'), '2026-06-08');
      assert.strictEqual(normalizeDate('abc'), null);
      assert.strictEqual(formatDateJa('2026-12-17'), '12月17日(木)');
      assert.strictEqual(formatDateShort('2026-06-08'), '6/8(月)');
    });

    test('ファイル名からシートを判定する', () => {
      assert.strictEqual(detectSheetKind('テニス部 - records.csv', 16), 'records');
      assert.strictEqual(detectSheetKind('テニス部 - reservers.csv', 3), 'reservers');
      assert.strictEqual(detectSheetKind('無題.csv', 3), null);
    });

    test('各シートの CSV を取り込み、旧版の画面と同じ金額になる', () => {
      const facilities = 'id,name,adult,child,light,allowChild,lightStart\nf1,桧原運動公園,"1,000",500,300,TRUE,19:00\n';
      const reservers = 'id,name,createdAt\nr1,保護者A,2026-01-01T00:00:00Z\n';
      const records =
        'id,date,fid,rn,st,et,lst,lh,ft,court,light,total,s,ca,cs,memo\n' +
        'a1,2026/06/18,f1,保護者A,18:00:00,20:00:00,19:00,1,子供,1000,300,1300,窓口精算,2026-06-01T00:00:00Z,active,"メモ, あり"\n' +
        'a2,2026/06/19,f1,保護者A,18:00,19:00,,0,大人,1000,0,1000,???,2026-06-01T00:00:00Z,cancelled,\n';
      const ledger = 'id,date,desc,income,expense,cat,balance,ca\nl1,2026/06/01,会費,"5,000",0,その他,5000,2026-06-01T00:00:00Z\n';
      const settings = 'key,value\nsunset_show_on_calendar,FALSE\nsunset_latitude,33.5\nsunset_twilight_type,sunset\n';

      const result = importFromSheetsCsv([
        { fileName: 'テニス部 - facilities.csv', text: facilities },
        { fileName: 'テニス部 - reservers.csv', text: reservers },
        { fileName: 'テニス部 - records.csv', text: records },
        { fileName: 'テニス部 - ledger.csv', text: ledger },
        { fileName: 'テニス部 - settings.csv', text: settings },
      ]);

      const d = result.data;
      assert.strictEqual(d.facilities[0].adultRatePerHour, 1000);
      assert.strictEqual(d.facilities[0].allowChildRate, true);
      assert.strictEqual(d.reservations.length, 2);
      const a1 = d.reservations.find((r) => r.id === 'a1')!;
      assert.strictEqual(a1.date, '2026-06-18');
      assert.strictEqual(a1.courtStartTime, '18:00');
      assert.strictEqual(a1.totalFee, 1300);
      assert.strictEqual(a1.settlementStatus, '窓口精算');
      assert.strictEqual(a1.memo, 'メモ, あり');
      const a2 = d.reservations.find((r) => r.id === 'a2')!;
      assert.strictEqual(a2.status, 'cancelled');
      assert.strictEqual(a2.settlementStatus, '未返金');
      assert.ok(result.warnings.some((w) => w.includes('精算ステータス')));
      assert.strictEqual(d.ledger[0].income, 5000);
      assert.deepStrictEqual(d.categories.map((c) => c.name), ['雑費', 'その他']);
      assert.strictEqual(d.sunsetSettings.showOnCalendar, false);
      assert.strictEqual(d.sunsetSettings.latitude, 33.5);
      assert.strictEqual(d.sunsetSettings.twilightType, 'sunset');
    });

    test('保護者のファイルが無い場合は予約の名前から保護者を作る', () => {
      const result = importFromSheetsCsv([
        { fileName: 'x - facilities.csv', text: 'h\nf1,a,1000,500,300,TRUE,\n' },
        { fileName: 'x - records.csv', text: 'h\nr1,2026-06-01,f1,田中,18:00,19:00,,0,大人,,,,未返金,,active,\nr2,2026-06-02,f1,田中,18:00,19:00,,0,大人,,,,未返金,,active,\n' },
      ]);
      assert.deepStrictEqual(result.data.reservers.map((r) => r.name), ['田中']);
    });

    test('予約も会計も無い場合や、判定できないファイルはエラーにする', () => {
      assert.throws(() => importFromSheetsCsv([{ fileName: 'x - facilities.csv', text: 'h\nf1,a,1,1,1,TRUE,\n' }]), SheetsImportError);
      assert.throws(() => importFromSheetsCsv([{ fileName: '無題.csv', text: 'a,b,c\n1,2,3\n' }]), SheetsImportError);
    });
  });
});
