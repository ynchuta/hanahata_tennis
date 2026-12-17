import {
  Facility,
  FeeType,
  LedgerCategory,
  LedgerRecord,
  MonthlyReportRow,
  Reservation,
  Reserver,
  SettlementStatus,
  SunsetSettings,
} from '@/types';
import { calculateFees } from '@/lib/calculator';
import { recalculateLedgerBalances } from '@/lib/ledger';
import { buildMonthlyReport } from '@/lib/report';
import { formatTime } from '@/lib/time';
import { KeyValueStore } from './store';
import {
  AppData,
  AppMeta,
  DEFAULT_CATEGORY_NAMES,
  DEFAULT_SUNSET_SETTINGS,
  SCHEMA_VERSION,
  STORE_KEYS,
  StoredLedgerRecord,
  StoredReservation,
  newId,
} from './schema';

export interface ReservationInput {
  date: string;
  facilityId: string;
  reserverName: string;
  courtStartTime: string;
  courtEndTime: string;
  lightHours: number;
  lightStartTime?: string;
  feeType: FeeType;
  memo: string;
  settlementStatus: SettlementStatus;
  status: 'active' | 'cancelled';
}

export interface LedgerInput {
  date: string;
  description: string;
  income: number;
  expense: number;
  category: string;
}

export type FacilityInput = Omit<Facility, 'id'>;

const UNKNOWN_FACILITY_NAME = '不明な施設';

export function toReservation(r: StoredReservation, facilities: Facility[]): Reservation {
  const facility = facilities.find((f) => f.id === r.facilityId);
  return {
    id: r.id,
    date: r.date,
    facilityName: facility?.name ?? (r.facilityName || UNKNOWN_FACILITY_NAME),
    reserverName: r.reserverName,
    courtStartTime: formatTime(r.courtStartTime),
    courtEndTime: formatTime(r.courtEndTime),
    lightHours: r.lightHours,
    lightStartTime: r.lightStartTime ? formatTime(r.lightStartTime) : undefined,
    feeType: r.feeType,
    courtFee: r.courtFee,
    lightFee: r.lightFee,
    totalFee: r.totalFee,
    memo: r.memo,
    settlementStatus: r.settlementStatus,
    status: r.status,
    createdAt: r.createdAt,
  };
}

/** 料金を現在の施設単価で計算し、予約データとして確定させる */
export function buildStoredReservation(
  input: ReservationInput,
  facility: Facility | undefined,
  base: { id: string; createdAt: string; updatedAt?: string }
): StoredReservation {
  const fees = facility
    ? calculateFees({
        facility,
        feeType: input.feeType,
        courtStartTime: input.courtStartTime,
        courtEndTime: input.courtEndTime,
        lightHours: input.lightHours,
      })
    : { courtFee: 0, lightFee: 0, totalFee: 0 };

  return {
    id: base.id,
    date: input.date,
    facilityId: input.facilityId,
    facilityName: facility?.name ?? UNKNOWN_FACILITY_NAME,
    reserverName: input.reserverName,
    courtStartTime: formatTime(input.courtStartTime),
    courtEndTime: formatTime(input.courtEndTime),
    lightHours: input.lightHours,
    lightStartTime: input.lightStartTime ? formatTime(input.lightStartTime) : undefined,
    feeType: input.feeType,
    courtFee: fees.courtFee,
    lightFee: fees.lightFee,
    totalFee: fees.totalFee,
    memo: input.memo,
    settlementStatus: input.settlementStatus,
    status: input.status,
    createdAt: base.createdAt,
    updatedAt: base.updatedAt,
  };
}

/**
 * 端末内に保存したデータを扱うリポジトリ。
 * 1人の担当者が1台の端末で使う前提で、各データをまとめて読み書きする。
 */
export class LocalRepository {
  private listeners = new Set<(meta: AppMeta) => void>();

  constructor(
    private readonly store: KeyValueStore,
    private readonly now: () => Date = () => new Date()
  ) {}

  /** データやバックアップ日時が変わったときに呼ばれる関数を登録する。戻り値で登録解除 */
  subscribe(listener: (meta: AppMeta) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(meta: AppMeta) {
    for (const l of this.listeners) l(meta);
  }

  private nowIso() {
    return this.now().toISOString();
  }

  private async read<T>(key: string, fallback: T): Promise<T> {
    const v = await this.store.get<T>(key);
    return v === undefined ? fallback : v;
  }

  /** データを書き込み、同時に「最終更新日時」を記録する */
  private async write(entries: Partial<Record<keyof AppData, unknown>>) {
    const meta: AppMeta = { ...(await this.getMeta()), lastModifiedAt: this.nowIso() };
    await this.store.setMany({
      ...entries,
      [STORE_KEYS.schemaVersion]: SCHEMA_VERSION,
      [STORE_KEYS.meta]: meta,
    });
    this.notify(meta);
  }

  /* ---------------- メタ情報 ---------------- */

  async getMeta(): Promise<AppMeta> {
    return this.read<AppMeta>(STORE_KEYS.meta, {});
  }

  async markExported(): Promise<AppMeta> {
    const meta = { ...(await this.getMeta()), lastExportedAt: this.nowIso() };
    await this.store.setMany({ [STORE_KEYS.meta]: meta });
    this.notify(meta);
    return meta;
  }

  /* ---------------- 施設 ---------------- */

  async getFacilities(): Promise<Facility[]> {
    return this.read<Facility[]>(STORE_KEYS.facilities, []);
  }

  async addFacility(input: FacilityInput): Promise<Facility> {
    const list = await this.getFacilities();
    const name = input.name.trim();
    if (!name) throw new Error('施設名を入力してください');
    if (list.some((f) => f.name === name)) throw new Error(`施設「${name}」は既に登録されています`);
    const facility: Facility = { ...input, name, id: newId() };
    await this.write({ facilities: [...list, facility] });
    return facility;
  }

  async updateFacility(id: string, input: Partial<FacilityInput>): Promise<Facility | null> {
    const list = await this.getFacilities();
    const current = list.find((f) => f.id === id);
    if (!current) return null;
    const name = input.name !== undefined ? input.name.trim() : current.name;
    if (!name) throw new Error('施設名を入力してください');
    if (list.some((f) => f.id !== id && f.name === name)) throw new Error(`施設「${name}」は既に登録されています`);
    const updated: Facility = { ...current, ...input, name, id };
    await this.write({ facilities: list.map((f) => (f.id === id ? updated : f)) });
    return updated;
  }

  async deleteFacility(id: string): Promise<boolean> {
    const list = await this.getFacilities();
    const filtered = list.filter((f) => f.id !== id);
    if (filtered.length === list.length) return false;
    await this.write({ facilities: filtered });
    return true;
  }

  /* ---------------- 保護者 ---------------- */

  async getReservers(): Promise<Reserver[]> {
    return this.read<Reserver[]>(STORE_KEYS.reservers, []);
  }

  async addReserver(rawName: string): Promise<Reserver> {
    const name = rawName.trim();
    if (!name) throw new Error('名前を入力してください');
    const list = await this.getReservers();
    if (list.some((r) => r.name === name)) throw new Error(`「${name}」さんは既に登録されています`);
    const reserver: Reserver = { id: newId(), name, createdAt: this.nowIso() };
    await this.write({ reservers: [...list, reserver] });
    return reserver;
  }

  async deleteReserver(id: string): Promise<boolean> {
    const list = await this.getReservers();
    const filtered = list.filter((r) => r.id !== id);
    if (filtered.length === list.length) return false;
    await this.write({ reservers: filtered });
    return true;
  }

  /* ---------------- 予約 ---------------- */

  private async getStoredReservations(): Promise<StoredReservation[]> {
    return this.read<StoredReservation[]>(STORE_KEYS.reservations, []);
  }

  async getReservations(): Promise<Reservation[]> {
    const [list, facilities] = await Promise.all([this.getStoredReservations(), this.getFacilities()]);
    return list.map((r) => toReservation(r, facilities));
  }

  async addReservation(input: ReservationInput): Promise<Reservation> {
    const [list, facilities] = await Promise.all([this.getStoredReservations(), this.getFacilities()]);
    const facility = facilities.find((f) => f.id === input.facilityId);
    if (!facility) throw new Error('施設が見つかりません');
    const stored = buildStoredReservation(input, facility, { id: newId(), createdAt: this.nowIso() });
    await this.write({ reservations: [...list, stored] });
    return toReservation(stored, facilities);
  }

  /** 予約内容の編集。料金は編集時点の施設単価で計算し直す */
  async updateReservation(id: string, input: ReservationInput): Promise<Reservation | null> {
    const [list, facilities] = await Promise.all([this.getStoredReservations(), this.getFacilities()]);
    const current = list.find((r) => r.id === id);
    if (!current) return null;
    const facility = facilities.find((f) => f.id === input.facilityId);
    if (!facility) throw new Error('施設が見つかりません');
    const stored = buildStoredReservation(input, facility, {
      id,
      createdAt: current.createdAt,
      updatedAt: this.nowIso(),
    });
    await this.write({ reservations: list.map((r) => (r.id === id ? stored : r)) });
    return toReservation(stored, facilities);
  }

  private async patchReservation(id: string, patch: Partial<StoredReservation>): Promise<Reservation | null> {
    const [list, facilities] = await Promise.all([this.getStoredReservations(), this.getFacilities()]);
    const current = list.find((r) => r.id === id);
    if (!current) return null;
    const updated: StoredReservation = { ...current, ...patch, updatedAt: this.nowIso() };
    await this.write({ reservations: list.map((r) => (r.id === id ? updated : r)) });
    return toReservation(updated, facilities);
  }

  async updateSettlementStatus(id: string, settlementStatus: SettlementStatus): Promise<Reservation | null> {
    return this.patchReservation(id, { settlementStatus });
  }

  async updateCancelStatus(id: string, status: 'active' | 'cancelled'): Promise<Reservation | null> {
    return this.patchReservation(id, { status });
  }

  async deleteReservation(id: string): Promise<boolean> {
    const list = await this.getStoredReservations();
    const filtered = list.filter((r) => r.id !== id);
    if (filtered.length === list.length) return false;
    await this.write({ reservations: filtered });
    return true;
  }

  /** 指定月・保護者の予約（キャンセル・窓口精算を除く）の返金ステータスをまとめて変更する */
  async updateSettlementByReserverMonth(
    month: string,
    reserverName: string,
    settlementStatus: SettlementStatus
  ): Promise<number> {
    const list = await this.getStoredReservations();
    let count = 0;
    const updatedAt = this.nowIso();
    const next = list.map((r) => {
      if (
        r.reserverName === reserverName &&
        r.date.startsWith(month) &&
        r.status !== 'cancelled' &&
        r.settlementStatus !== '窓口精算' &&
        r.settlementStatus !== settlementStatus
      ) {
        count++;
        return { ...r, settlementStatus, updatedAt };
      }
      return r;
    });
    if (count > 0) await this.write({ reservations: next });
    return count;
  }

  async getMonthlyReport(month: string): Promise<MonthlyReportRow[]> {
    return buildMonthlyReport(await this.getReservations(), month);
  }

  /* ---------------- 会計 ---------------- */

  private async getStoredLedger(): Promise<StoredLedgerRecord[]> {
    return this.read<StoredLedgerRecord[]>(STORE_KEYS.ledger, []);
  }

  async getLedgerRecords(): Promise<LedgerRecord[]> {
    return recalculateLedgerBalances(await this.getStoredLedger());
  }

  private validateLedger(input: LedgerInput) {
    if (!input.date) throw new Error('日付を入力してください');
    if (!input.description.trim()) throw new Error('摘要を入力してください');
    if (!(input.income >= 0) || !(input.expense >= 0)) throw new Error('金額が正しくありません');
  }

  async addLedgerRecord(input: LedgerInput): Promise<LedgerRecord> {
    this.validateLedger(input);
    const list = await this.getStoredLedger();
    const record: StoredLedgerRecord = { ...input, description: input.description.trim(), id: newId(), createdAt: this.nowIso() };
    const next = [...list, record];
    await this.write({ ledger: next });
    return recalculateLedgerBalances(next).find((r) => r.id === record.id)!;
  }

  async updateLedgerRecord(id: string, input: LedgerInput): Promise<LedgerRecord | null> {
    this.validateLedger(input);
    const list = await this.getStoredLedger();
    if (!list.some((r) => r.id === id)) return null;
    const next = list.map((r) => (r.id === id ? { ...r, ...input, description: input.description.trim() } : r));
    await this.write({ ledger: next });
    return recalculateLedgerBalances(next).find((r) => r.id === id) ?? null;
  }

  async deleteLedgerRecord(id: string): Promise<boolean> {
    const list = await this.getStoredLedger();
    const filtered = list.filter((r) => r.id !== id);
    if (filtered.length === list.length) return false;
    await this.write({ ledger: filtered });
    return true;
  }

  /* ---------------- 会計分類 ---------------- */

  async getCategories(): Promise<LedgerCategory[]> {
    const list = await this.store.get<LedgerCategory[]>(STORE_KEYS.categories);
    if (list !== undefined) return list;
    // 初回のみ既定の分類を用意する
    const createdAt = this.nowIso();
    const defaults = DEFAULT_CATEGORY_NAMES.map((name) => ({ id: newId(), name, createdAt }));
    await this.store.setMany({ [STORE_KEYS.categories]: defaults });
    return defaults;
  }

  async addCategory(rawName: string): Promise<LedgerCategory> {
    const name = rawName.trim();
    if (!name) throw new Error('分類名を入力してください');
    const list = await this.getCategories();
    if (list.some((c) => c.name === name)) throw new Error('その分類は既に登録されています');
    const category: LedgerCategory = { id: newId(), name, createdAt: this.nowIso() };
    await this.write({ categories: [...list, category] });
    return category;
  }

  async deleteCategory(id: string): Promise<boolean> {
    const list = await this.getCategories();
    const filtered = list.filter((c) => c.id !== id);
    if (filtered.length === list.length) return false;
    await this.write({ categories: filtered });
    return true;
  }

  /* ---------------- 日没表示設定 ---------------- */

  async getSunsetSettings(): Promise<SunsetSettings> {
    const saved = await this.store.get<Partial<SunsetSettings>>(STORE_KEYS.sunsetSettings);
    return { ...DEFAULT_SUNSET_SETTINGS, ...(saved ?? {}) };
  }

  async saveSunsetSettings(patch: Partial<SunsetSettings>): Promise<SunsetSettings> {
    const updated = { ...(await this.getSunsetSettings()), ...patch };
    await this.write({ sunsetSettings: updated });
    return updated;
  }

  /* ---------------- 全データ（バックアップ・引継ぎ用） ---------------- */

  async exportAll(): Promise<AppData> {
    const [facilities, reservers, reservations, ledger, categories, sunsetSettings] = await Promise.all([
      this.getFacilities(),
      this.getReservers(),
      this.getStoredReservations(),
      this.getStoredLedger(),
      this.getCategories(),
      this.getSunsetSettings(),
    ]);
    return { facilities, reservers, reservations, ledger, categories, sunsetSettings };
  }

  /** 端末内の全データを置き換える（1つのトランザクションで書き込む） */
  async replaceAll(data: AppData): Promise<void> {
    await this.write({
      facilities: data.facilities,
      reservers: data.reservers,
      reservations: data.reservations,
      ledger: data.ledger,
      categories: data.categories,
      sunsetSettings: data.sunsetSettings,
    });
  }

  async hasAnyData(): Promise<boolean> {
    const d = await this.exportAll();
    return d.facilities.length + d.reservers.length + d.reservations.length + d.ledger.length > 0;
  }
}
