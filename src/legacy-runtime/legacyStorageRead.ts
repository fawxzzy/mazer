/**
 * Three-way storage read: a stored value, no stored value, or a read that FAILED.
 *
 * A storage wrapper that folds a thrown `getItem` into "empty" and then writes a record replaces whatever the
 * browser still holds (the coin store bug fixed in #828). Callers that read-modify-write use this so they can
 * tell "nothing stored" (`ok` with `raw: null`, safe to write) from "could not look" (`ok: false`, never write).
 */
export interface LegacyStorageReader {
  getItem(key: string): string | null;
}

export type LegacyStorageRead =
  | { readonly ok: true; readonly raw: string | null }
  | { readonly ok: false };

export const readLegacyStorageItem = (storage: LegacyStorageReader, key: string): LegacyStorageRead => {
  try {
    return { ok: true, raw: storage.getItem(key) };
  } catch {
    return { ok: false };
  }
};
