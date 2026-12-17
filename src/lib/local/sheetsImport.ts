/**
 * 旧版（Google スプレッドシート保存）のデータを取り込む。
 * スプレッドシートの各シートを「ファイル > ダウンロード > CSV」で書き出したファイルを読み込む想定。
 * スプレッドシート側は読み取るだけで、一切変更しない。
 */
import { Facility, FeeType, LedgerCategory, Reserver, SettlementStatus, SunsetSettings } from '@/types';
import { formatTime, normalizeDate } from '@/lib/time';
import { parseCsv } from './csv';
import { buildStoredReservation } from './repository';
import {
  AppData,
  DEFAULT_SUNSET_SETTINGS,
  SETTLEMENT_STATUSES,
  StoredLedgerRecord,
  StoredReservation,
  emptyAppData,
  newId,
} from './schema';

export type SheetKind = 'facilities' | 'reservers' | 'records' | 'ledger' | 'categories' | 'settings';

export const SHEET_LABELS: Record<SheetKind, string> = {
  facilities: '施設（facilities）',
  reservers: '保護者（reservers）',
  records: '予約（records）',
  ledger: '会計（ledger）',
  categories: '会計分類（categories）',
  settings: '設定（settings）',
};

const SHEET_KINDS: SheetKind[] = ['facilities', 'reservers', 'records', 'ledger', 'categories', 'settings'];

export interface CsvSource {
  fileName: string;
  text: string;
}

export interface SheetsImportResult {
  data: AppData;
  /** 読み込んだシートの種類とファイル名 */
  detected: { kind: SheetKind; fileName: string; rows: number }[];
  warnings: string[];
}

export class SheetsImportError extends Error {}

/** ファイル名（例: "テニス部 - records.csv"）から、どのシートかを判定する */
export function detectSheetKind(fileName: string, columnCount: number): SheetKind | null {
  const base = fileName.toLowerCase().replace(/\.csv$/, '');
  // 「records」と「reservers」など部分一致の誤判定を避けるため、末尾に近い方を優先
  let best: { kind: SheetKind; pos: number } | null = null;
  for (const kind of SHEET_KINDS) {
    const pos = base.lastIndexOf(kind);
    if (pos >= 0 && (!best || pos > best.pos)) best = { kind, pos };
  }
  if (best) return best.kind;
  // ファイル名で判定できない場合は列数で判定（列数が同じシートがあるものは判定しない）
  if (columnCount >= 15) return 'records';
  if (columnCount === 8) return 'ledger';
  if (columnCount === 7 || columnCount === 6) return 'facilities';
  if (columnCount === 2) return 'settings';
  return null;
}

function cell(row: string[], i: number): string {
  return (row[i] ?? '').trim();
}

function toNumber(v: string): number {
  const n = Number(v.replace(/[,¥￥\s円]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function toBool(v: string): boolean {
  const s = v.trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes';
}

function bodyRows(rows: string[][]): string[][] {
  // 旧版は1行目を見出しとして2行目から読み込んでいたため、同じく1行目を飛ばす
  return rows.slice(1).filter((r) => r.some((f) => f.trim() !== '') && cell(r, 0) !== '');
}

export function importFromSheetsCsv(sources: CsvSource[], now: Date = new Date()): SheetsImportResult {
  const warnings: string[] = [];
  const detected: SheetsImportResult['detected'] = [];
  const byKind = new Map<SheetKind, string[][]>();

  for (const src of sources) {
    const rows = parseCsv(src.text);
    const colCount = Math.max(0, ...rows.map((r) => r.length));
    const kind = detectSheetKind(src.fileName, colCount);
    if (!kind) {
      throw new SheetsImportError(
        `「${src.fileName}」がどのシートのデータか判定できませんでした。ファイル名にシート名（records / facilities / reservers / ledger / categories / settings）を含めてください`
      );
    }
    if (byKind.has(kind)) {
      throw new SheetsImportError(`${SHEET_LABELS[kind]} のファイルが複数選ばれています`);
    }
    const body = bodyRows(rows);
    byKind.set(kind, body);
    detected.push({ kind, fileName: src.fileName, rows: body.length });
  }

  if (!byKind.has('records') && !byKind.has('ledger')) {
    throw new SheetsImportError('予約（records）か会計（ledger）のファイルを少なくとも1つ選んでください');
  }
  if (byKind.has('records') && !byKind.has('facilities')) {
    warnings.push('施設（facilities）のファイルが無いため、予約の施設名は「不明な施設」になります');
  }

  const data = emptyAppData();
  const nowIso = now.toISOString();

  // 施設
  data.facilities = (byKind.get('facilities') ?? []).map(
    (r): Facility => ({
      id: cell(r, 0),
      name: cell(r, 1),
      adultRatePerHour: toNumber(cell(r, 2)),
      childRatePerHour: toNumber(cell(r, 3)),
      lightRatePerHour: toNumber(cell(r, 4)),
      allowChildRate: toBool(cell(r, 5)),
      defaultLightStartTime: cell(r, 6) ? formatTime(cell(r, 6)) : undefined,
    })
  );

  // 保護者
  data.reservers = (byKind.get('reservers') ?? []).map(
    (r): Reserver => ({ id: cell(r, 0), name: cell(r, 1), createdAt: cell(r, 2) || nowIso })
  );

  // 予約（料金は旧版の画面表示と同じく、施設の現在の単価で計算する）
  const records = byKind.get('records') ?? [];
  let unknownStatus = 0;
  data.reservations = records.flatMap((r, i): StoredReservation[] => {
    const date = normalizeDate(cell(r, 1));
    const feeTypeRaw = cell(r, 8);
    if (!date || !cell(r, 4) || !cell(r, 5)) {
      warnings.push(`予約 ${i + 2}行目: 日付または時間が読み取れないため取り込みませんでした`);
      return [];
    }
    const feeType: FeeType = feeTypeRaw === '子供' ? '子供' : '大人';
    let settlementStatus = cell(r, 12) as SettlementStatus;
    if (!SETTLEMENT_STATUSES.includes(settlementStatus)) {
      unknownStatus++;
      settlementStatus = '未返金';
    }
    const cancel = cell(r, 14) === 'cancelled' ? 'cancelled' : 'active';
    const facilityId = cell(r, 2);
    const facility = data.facilities.find((f) => f.id === facilityId);
    const stored = buildStoredReservation(
      {
        date,
        facilityId,
        reserverName: cell(r, 3),
        courtStartTime: cell(r, 4),
        courtEndTime: cell(r, 5),
        lightStartTime: cell(r, 6) || undefined,
        lightHours: toNumber(cell(r, 7)),
        feeType,
        memo: r[15] ?? '',
        settlementStatus,
        status: cancel,
      },
      facility,
      { id: cell(r, 0), createdAt: cell(r, 13) || nowIso }
    );
    if (!facility) {
      // 施設が見つからない場合は、スプレッドシートに保存されていた金額を使う
      stored.courtFee = toNumber(cell(r, 9));
      stored.lightFee = toNumber(cell(r, 10));
      stored.totalFee = toNumber(cell(r, 11));
    }
    return [stored];
  });
  if (unknownStatus > 0) {
    warnings.push(`精算ステータスが読み取れない予約が ${unknownStatus}件あり、「未返金」として取り込みました`);
  }

  // 保護者のファイルが無い場合は、予約に出てくる名前から保護者一覧を作る
  if (!byKind.has('reservers') && data.reservations.length > 0) {
    const names = Array.from(new Set(data.reservations.map((r) => r.reserverName).filter(Boolean)));
    data.reservers = names.map((name) => ({ id: newId(), name, createdAt: nowIso }));
    warnings.push(`保護者（reservers）のファイルが無いため、予約に出てくる ${names.length}名を保護者として登録します`);
  }

  // 会計（残高は取り込み後に再計算する）
  data.ledger = (byKind.get('ledger') ?? []).flatMap((r, i): StoredLedgerRecord[] => {
    const date = normalizeDate(cell(r, 1));
    if (!date) {
      warnings.push(`会計 ${i + 2}行目: 日付が読み取れないため取り込みませんでした`);
      return [];
    }
    return [
      {
        id: cell(r, 0),
        date,
        description: cell(r, 2),
        income: toNumber(cell(r, 3)),
        expense: toNumber(cell(r, 4)),
        category: cell(r, 5) || 'その他',
        createdAt: cell(r, 7) || nowIso,
      },
    ];
  });

  // 会計分類（ファイルが無い場合は会計データで使われている分類から作る）
  if (byKind.has('categories')) {
    data.categories = (byKind.get('categories') ?? []).map(
      (r): LedgerCategory => ({ id: cell(r, 0), name: cell(r, 1), createdAt: cell(r, 2) || nowIso })
    );
  } else {
    const names = Array.from(new Set(['雑費', 'その他', ...data.ledger.map((l) => l.category)]));
    data.categories = names.map((name) => ({ id: newId(), name, createdAt: nowIso }));
  }

  // 日没表示設定
  if (byKind.has('settings')) {
    const map = new Map<string, string>();
    for (const r of byKind.get('settings') ?? []) map.set(cell(r, 0), cell(r, 1));
    const twilight = map.get('sunset_twilight_type');
    const lat = Number(map.get('sunset_latitude'));
    const lng = Number(map.get('sunset_longitude'));
    const show = map.get('sunset_show_on_calendar');
    const settings: SunsetSettings = {
      showOnCalendar: show === undefined || show === '' ? DEFAULT_SUNSET_SETTINGS.showOnCalendar : toBool(show),
      locationName: map.get('sunset_location_name') || DEFAULT_SUNSET_SETTINGS.locationName,
      latitude: Number.isFinite(lat) && map.get('sunset_latitude') ? lat : DEFAULT_SUNSET_SETTINGS.latitude,
      longitude: Number.isFinite(lng) && map.get('sunset_longitude') ? lng : DEFAULT_SUNSET_SETTINGS.longitude,
      twilightType:
        twilight === 'sunset' || twilight === 'civil' || twilight === 'nautical' || twilight === 'astronomical'
          ? twilight
          : DEFAULT_SUNSET_SETTINGS.twilightType,
    };
    data.sunsetSettings = settings;
  }

  // ID の重複・欠落チェック
  const checkIds = (label: string, items: { id: string }[]) => {
    const seen = new Set<string>();
    for (const item of items) {
      if (!item.id) throw new SheetsImportError(`${label}に ID が空の行があります`);
      if (seen.has(item.id)) throw new SheetsImportError(`${label}に ID「${item.id}」が重複しています`);
      seen.add(item.id);
    }
  };
  checkIds('施設', data.facilities);
  checkIds('保護者', data.reservers);
  checkIds('予約', data.reservations);
  checkIds('会計', data.ledger);

  const unknownFacility = data.reservations.filter((r) => !data.facilities.some((f) => f.id === r.facilityId)).length;
  if (byKind.has('facilities') && unknownFacility > 0) {
    warnings.push(`施設が見つからない予約が ${unknownFacility}件あります（スプレッドシートに保存されていた金額で取り込みました）`);
  }

  return { data, detected, warnings };
}
