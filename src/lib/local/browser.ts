'use client';

import { LocalRepository } from './repository';
import { createIndexedDbStore } from './store';

let repo: LocalRepository | null = null;

/** ブラウザ（端末）内の IndexedDB を使うリポジトリ。画面側からはこれだけを使う */
export function getRepository(): LocalRepository {
  if (!repo) repo = new LocalRepository(createIndexedDbStore());
  return repo;
}

/**
 * ブラウザに「この保存データを自動削除しないで」と依頼する。
 * 結果は true（永続化済み）/ false（ブラウザ判断で消える可能性あり）/ null（非対応）。
 */
export async function requestPersistentStorage(): Promise<boolean | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return null;
  try {
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return null;
  }
}

/** テキストをファイルとして端末にダウンロードさせる */
export function downloadTextFile(fileName: string, text: string, mime = 'application/json') {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
