/**
 * Восстановление резервной копии с полной заменой.
 *
 * Вся замена идёт одной транзакцией Dexie: если запись оборвётся, база
 * останется в прежнем состоянии. Настройки устройства и служебные ключи
 * (`kv`, кроме `profile`) не трогаются — копия их и не содержит.
 */
import type { BackupTable } from './schema';
import { db, type Tombstone } from './db';
import { notifyLocalChange } from '../sync/signal';
import { toPlainValue } from '../utils/plain';
import {
  buildRestorePlan,
  type BackupRow,
  type CurrentRestoreState,
  type ParsedBackup
} from '../utils/backup';

const PROFILE_KEY = 'profile';

export interface RestoreResult {
  restoreAt: number;
  tables: BackupTable[];
  rows: number;
  tombstones: number;
  preserved: BackupTable[];
  profile: 'replaced' | 'removed' | 'kept';
  warnings: string[];
}

/**
 * Заменяет управляемые таблицы копией. Старые надгробия сохраняются, чтобы
 * удалённое не «воскресло» из облака; для новых удалений создаются новые.
 */
export async function applyBackup(backup: ParsedBackup): Promise<RestoreResult> {
  const restoreAt = Date.now();
  const stores = [...backup.managed.map((name) => db.table(name)), db.kv, db.tombstones];

  const result = await db.transaction('rw', stores, async (): Promise<RestoreResult> => {
    const current: CurrentRestoreState = { ids: {}, tombstones: [] };
    for (const name of backup.managed) {
      const table = db.table<BackupRow, string>(name);
      const keys = await table.toCollection().primaryKeys();
      current.ids[name] = keys.map((key) => String(key));
    }
    current.tombstones = (await db.tombstones.toArray()).map((row) => ({
      type: row.type,
      refId: row.refId
    }));

    const plan = buildRestorePlan(backup, current, restoreAt);

    // 1. Полностью заменяем разделы, которые есть в копии. Это и есть отличие
    // восстановления от импорта: строк, которых нет в копии, больше не будет.
    for (const name of plan.managedTables) {
      const table = db.table<BackupRow, string>(name);
      await table.clear();
      const rows = plan.rows[name] ?? [];
      if (rows.length > 0) await table.bulkPut(rows.map((row) => toPlainValue(row)));
    }

    // 2. Профиль — единственный ключ kv, который входит в копию. Остальные
    // настройки устройства (ключ API, прокси, тема) остаются как были.
    if (plan.profile.managed) {
      if (plan.profile.value) {
        await db.kv.put({ key: PROFILE_KEY, value: toPlainValue(plan.profile.value), dirty: 1 });
      } else {
        await db.kv.delete(PROFILE_KEY);
      }
    }

    // 3. Переписываем надгробия только управляемых разделов. Надгробия
    // разделов, которых в старой копии не было (например, здоровья), не трогаем.
    if (plan.tombstoneTypes.length > 0) {
      await db.tombstones.where('type').anyOf(plan.tombstoneTypes).delete();
    }
    if (plan.tombstones.length > 0) {
      await db.tombstones.bulkPut(
        plan.tombstones.map((row) => ({
          ...row,
          type: row.type as Tombstone['type']
        }))
      );
    }

    const rows = plan.managedTables.reduce((sum, name) => sum + plan.counts[name], 0);
    const profile: RestoreResult['profile'] = plan.profile.managed
      ? plan.profile.value
        ? 'replaced'
        : 'removed'
      : 'kept';
    return {
      restoreAt,
      tables: [...plan.managedTables],
      rows,
      tombstones: plan.tombstones.length,
      preserved: [...plan.preservedTables],
      profile,
      warnings: [...plan.warnings]
    };
  });

  // Сообщаем приложению, что данные изменились. Во время восстановления
  // движок синхронизации этот сигнал не запускает обычный pull.
  notifyLocalChange();
  return result;
}
