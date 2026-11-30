/**
 * Восстановление резервной копии с полной заменой.
 *
 * Вся замена идёт одной транзакцией Dexie: если запись оборвётся, база
 * останется в прежнем состоянии. Настройки устройства и служебные ключи
 * (`kv`, кроме `profile`) не трогаются — копия их и не содержит.
 *
 * Сам план применяет `utils/backup-apply.ts`; здесь только адаптер Dexie,
 * поэтому правила замены проверяются тестом без базы.
 */
import type { BackupTable } from './schema';
import { db, type Tombstone } from './db';
import { notifyLocalChange } from '../sync/signal';
import { toPlainValue } from '../utils/plain';
import type { BackupRow, ParsedBackup, RestoreTombstone } from '../utils/backup';
import { applyRestorePlan, type RestoreResult, type RestoreTarget } from '../utils/backup-apply';

export type { RestoreResult };

const PROFILE_KEY = 'profile';

/** Хранилище плана поверх настоящей базы: все вызовы идут внутри транзакции. */
function dexieTarget(): RestoreTarget {
  return {
    listIds: async (name: BackupTable) => {
      const keys = await db.table<BackupRow, string>(name).toCollection().primaryKeys();
      return keys.map((key) => String(key));
    },
    listTombstones: async () => {
      const rows = await db.tombstones.toArray();
      return rows.map((row) => ({ type: row.type, refId: row.refId }));
    },
    replaceTable: async (name: BackupTable, rows: BackupRow[]) => {
      const table = db.table<BackupRow, string>(name);
      await table.clear();
      if (rows.length > 0) await table.bulkPut(rows.map((row) => toPlainValue(row)));
    },
    writeProfile: async (value: BackupRow) => {
      await db.kv.put({ key: PROFILE_KEY, value: toPlainValue(value), dirty: 1 });
    },
    deleteProfile: async () => {
      await db.kv.delete(PROFILE_KEY);
    },
    deleteTombstones: async (types: string[]) => {
      await db.tombstones.where('type').anyOf(types).delete();
    },
    writeTombstones: async (rows: RestoreTombstone[]) => {
      await db.tombstones.bulkPut(
        rows.map((row) => ({ ...row, type: row.type as Tombstone['type'] }))
      );
    }
  };
}

/**
 * Заменяет управляемые таблицы копией. Старые надгробия сохраняются, чтобы
 * удалённое не «воскресло» из облака; для новых удалений создаются новые.
 */
export async function applyBackup(backup: ParsedBackup): Promise<RestoreResult> {
  const restoreAt = Date.now();
  const stores = [...backup.managed.map((name) => db.table(name)), db.kv, db.tombstones];

  const result = await db.transaction('rw', stores, () =>
    applyRestorePlan(backup, dexieTarget(), restoreAt)
  );

  // Сообщаем приложению, что данные изменились. Во время восстановления
  // движок синхронизации этот сигнал не запускает обычный pull.
  notifyLocalChange();
  return result;
}

