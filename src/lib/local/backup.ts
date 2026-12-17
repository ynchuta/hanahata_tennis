import { Facility, LedgerCategory, Reserver, SunsetSettings } from '@/types';
import { normalizeDate } from '@/lib/time';
import {
  AppData,
  DEFAULT_SUNSET_SETTINGS,
  SCHEMA_VERSION,
  SETTLEMENT_STATUSES,
  StoredLedgerRecord,
  StoredReservation,
} from './schema';

export const BACKUP_APP_ID = 'hanahata-tennis-nighter';

export interface BackupFile {
  app: typeof BACKUP_APP_ID;
  schemaVersion: number;
  exportedAt: string;
  data: AppData;
}

export function createBackup(data: AppData, now: Date = new Date()): BackupFile {
  return { app: BACKUP_APP_ID, schemaVersion: SCHEMA_VERSION, exportedAt: now.toISOString(), data };
}

export function backupFileName(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  return `nighter-backup-${stamp}.json`;
}

export class BackupFormatError extends Error {}

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function fail(msg: string): never {
  throw new BackupFormatError(msg);
}

function str(o: Obj, key: string, where: string, required = true): string {
  const v = o[key];
  if (v === undefined || v === null || v === '') {
    if (required) fail(`${where}: 「${key}」がありません`);
    return '';
  }
  if (typeof v !== 'string') fail(`${where}: 「${key}」が文字列ではありません`);
  return v;
}

function num(o: Obj, key: string, where: string): number {
  const v = o[key];
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${where}: 「${key}」が数値ではありません`);
  return v;
}

function arr(o: Obj, key: string): unknown[] {
  const v = o[key];
  if (v === undefined) return [];
  if (!Array.isArray(v)) fail(`「${key}」が一覧形式ではありません`);
  return v;
}

function parseFacility(v: unknown, i: number): Facility {
  const where = `施設${i + 1}件目`;
  if (!isObj(v)) fail(`${where}の形式が正しくありません`);
  return {
    id: str(v, 'id', where),
    name: str(v, 'name', where),
    adultRatePerHour: num(v, 'adultRatePerHour', where),
    childRatePerHour: num(v, 'childRatePerHour', where),
    lightRatePerHour: num(v, 'lightRatePerHour', where),
    allowChildRate: Boolean(v.allowChildRate),
    defaultLightStartTime: str(v, 'defaultLightStartTime', where, false) || undefined,
  };
}

function parseReserver(v: unknown, i: number): Reserver {
  const where = `保護者${i + 1}件目`;
  if (!isObj(v)) fail(`${where}の形式が正しくありません`);
  return { id: str(v, 'id', where), name: str(v, 'name', where), createdAt: str(v, 'createdAt', where, false) };
}

function parseReservation(v: unknown, i: number): StoredReservation {
  const where = `予約${i + 1}件目`;
  if (!isObj(v)) fail(`${where}の形式が正しくありません`);
  const date = normalizeDate(str(v, 'date', where));
  if (!date) fail(`${where}: 日付が正しくありません`);
  const feeType = str(v, 'feeType', where);
  if (feeType !== '大人' && feeType !== '子供') fail(`${where}: 料金区分が正しくありません`);
  const settlementStatus = str(v, 'settlementStatus', where);
  if (!(SETTLEMENT_STATUSES as string[]).includes(settlementStatus)) fail(`${where}: 精算ステータスが正しくありません`);
  const status = str(v, 'status', where, false) || 'active';
  if (status !== 'active' && status !== 'cancelled') fail(`${where}: キャンセル状態が正しくありません`);
  return {
    id: str(v, 'id', where),
    date,
    facilityId: str(v, 'facilityId', where),
    facilityName: str(v, 'facilityName', where, false),
    reserverName: str(v, 'reserverName', where),
    courtStartTime: str(v, 'courtStartTime', where),
    courtEndTime: str(v, 'courtEndTime', where),
    lightHours: num(v, 'lightHours', where),
    lightStartTime: str(v, 'lightStartTime', where, false) || undefined,
    feeType,
    courtFee: num(v, 'courtFee', where),
    lightFee: num(v, 'lightFee', where),
    totalFee: num(v, 'totalFee', where),
    memo: str(v, 'memo', where, false),
    settlementStatus: settlementStatus as StoredReservation['settlementStatus'],
    status,
    createdAt: str(v, 'createdAt', where, false),
    updatedAt: str(v, 'updatedAt', where, false) || undefined,
  };
}

function parseLedger(v: unknown, i: number): StoredLedgerRecord {
  const where = `会計${i + 1}件目`;
  if (!isObj(v)) fail(`${where}の形式が正しくありません`);
  const date = normalizeDate(str(v, 'date', where));
  if (!date) fail(`${where}: 日付が正しくありません`);
  return {
    id: str(v, 'id', where),
    date,
    description: str(v, 'description', where, false),
    income: num(v, 'income', where),
    expense: num(v, 'expense', where),
    category: str(v, 'category', where, false) || 'その他',
    createdAt: str(v, 'createdAt', where, false),
  };
}

function parseCategory(v: unknown, i: number): LedgerCategory {
  const where = `会計分類${i + 1}件目`;
  if (!isObj(v)) fail(`${where}の形式が正しくありません`);
  return { id: str(v, 'id', where), name: str(v, 'name', where), createdAt: str(v, 'createdAt', where, false) };
}

function parseSunset(v: unknown): SunsetSettings {
  if (!isObj(v)) return { ...DEFAULT_SUNSET_SETTINGS };
  const twilight = v.twilightType;
  return {
    showOnCalendar: typeof v.showOnCalendar === 'boolean' ? v.showOnCalendar : DEFAULT_SUNSET_SETTINGS.showOnCalendar,
    locationName: typeof v.locationName === 'string' ? v.locationName : DEFAULT_SUNSET_SETTINGS.locationName,
    latitude: typeof v.latitude === 'number' && Number.isFinite(v.latitude) ? v.latitude : DEFAULT_SUNSET_SETTINGS.latitude,
    longitude: typeof v.longitude === 'number' && Number.isFinite(v.longitude) ? v.longitude : DEFAULT_SUNSET_SETTINGS.longitude,
    twilightType:
      twilight === 'sunset' || twilight === 'civil' || twilight === 'nautical' || twilight === 'astronomical'
        ? twilight
        : DEFAULT_SUNSET_SETTINGS.twilightType,
  };
}

/** AppData として正しい形かを検証する（読み込み前に全件チェックし、1件でも不正なら何も変更しない） */
export function validateAppData(raw: unknown): AppData {
  if (!isObj(raw)) fail('データの形式が正しくありません');
  return {
    facilities: arr(raw, 'facilities').map(parseFacility),
    reservers: arr(raw, 'reservers').map(parseReserver),
    reservations: arr(raw, 'reservations').map(parseReservation),
    ledger: arr(raw, 'ledger').map(parseLedger),
    categories: arr(raw, 'categories').map(parseCategory),
    sunsetSettings: parseSunset(raw.sunsetSettings),
  };
}

/** バックアップファイル（JSON 文字列）を読み取り、検証済みのデータを返す */
export function parseBackup(text: string): BackupFile {
  let json: unknown;
  try {
    json = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    fail('JSON として読み取れませんでした。バックアップファイルを選んでください');
  }
  if (!isObj(json) || json.app !== BACKUP_APP_ID) {
    fail('このアプリのバックアップファイルではありません');
  }
  const version = json.schemaVersion;
  if (typeof version !== 'number' || version > SCHEMA_VERSION) {
    fail('新しいバージョンのアプリで作られたバックアップです。アプリを更新してから読み込んでください');
  }
  return {
    app: BACKUP_APP_ID,
    schemaVersion: version,
    exportedAt: typeof json.exportedAt === 'string' ? json.exportedAt : '',
    data: validateAppData(json.data),
  };
}

export interface DataCounts {
  facilities: number;
  reservers: number;
  reservations: number;
  ledger: number;
  categories: number;
}

export function countData(data: AppData): DataCounts {
  return {
    facilities: data.facilities.length,
    reservers: data.reservers.length,
    reservations: data.reservations.length,
    ledger: data.ledger.length,
    categories: data.categories.length,
  };
}

export function describeCounts(c: DataCounts): string {
  return `施設 ${c.facilities}件 / 保護者 ${c.reservers}件 / 予約 ${c.reservations}件 / 会計 ${c.ledger}件 / 会計分類 ${c.categories}件`;
}

/** バックアップを促すべきかの判定 */
export const BACKUP_REMINDER_DAYS = 14;

export function shouldRemindBackup(
  meta: { lastExportedAt?: string; lastModifiedAt?: string },
  now: Date = new Date()
): boolean {
  if (!meta.lastModifiedAt) return false; // まだ何も変更していない
  if (!meta.lastExportedAt) return true; // 一度も書き出していない
  if (meta.lastModifiedAt <= meta.lastExportedAt) return false; // 書き出し後に変更なし
  const elapsed = now.getTime() - new Date(meta.lastExportedAt).getTime();
  return elapsed >= BACKUP_REMINDER_DAYS * 24 * 60 * 60 * 1000;
}
