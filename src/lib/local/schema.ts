import {
  Facility,
  FeeType,
  LedgerCategory,
  Reserver,
  SettlementStatus,
  SunsetSettings,
} from '@/types';

/** 端末に保存する予約データ。料金は登録・編集した時点の単価で確定して保存する */
export interface StoredReservation {
  id: string;
  date: string; // YYYY-MM-DD
  facilityId: string;
  /** 施設名のスナップショット（施設を削除した後も表示できるように） */
  facilityName: string;
  reserverName: string;
  courtStartTime: string; // HH:MM
  courtEndTime: string; // HH:MM
  lightHours: number;
  lightStartTime?: string;
  feeType: FeeType;
  courtFee: number;
  lightFee: number;
  totalFee: number;
  memo: string;
  settlementStatus: SettlementStatus;
  status: 'active' | 'cancelled';
  createdAt: string;
  updatedAt?: string;
}

/** 端末に保存する会計データ（残高は保存せず読み出し時に計算する） */
export interface StoredLedgerRecord {
  id: string;
  date: string;
  description: string;
  income: number;
  expense: number;
  category: string;
  createdAt: string;
}

export interface AppData {
  facilities: Facility[];
  reservers: Reserver[];
  reservations: StoredReservation[];
  ledger: StoredLedgerRecord[];
  categories: LedgerCategory[];
  sunsetSettings: SunsetSettings;
}

export interface AppMeta {
  /** 最後にバックアップを書き出した日時 */
  lastExportedAt?: string;
  /** 最後にデータを変更した日時 */
  lastModifiedAt?: string;
}

export const SCHEMA_VERSION = 1;

export const DEFAULT_CATEGORY_NAMES = ['雑費', 'その他'];

export const DEFAULT_SUNSET_SETTINGS: SunsetSettings = {
  showOnCalendar: true,
  locationName: '福岡市南区桧原（テニスコート）',
  latitude: 33.54,
  longitude: 130.395,
  twilightType: 'civil',
};

export const SETTLEMENT_STATUSES: SettlementStatus[] = ['未返金', '返金済', '窓口精算', '未精算', '精算済'];

export const STORE_KEYS = {
  facilities: 'facilities',
  reservers: 'reservers',
  reservations: 'reservations',
  ledger: 'ledger',
  categories: 'categories',
  sunsetSettings: 'sunsetSettings',
  meta: 'meta',
  schemaVersion: 'schemaVersion',
} as const;

export function emptyAppData(): AppData {
  return {
    facilities: [],
    reservers: [],
    reservations: [],
    ledger: [],
    categories: [],
    sunsetSettings: { ...DEFAULT_SUNSET_SETTINGS },
  };
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}
