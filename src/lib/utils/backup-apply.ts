/**
 * Применение плана замены к хранилищу через узкий интерфейс.
 *
 * Модуль намеренно не зависит ни от Dexie, ни от Svelte: `db/restore.ts`
 * подставляет адаптер поверх настоящей базы, а `npm run test:backup` —
 * хранилище в памяти. Так проверяется не только построение плана, но и то,
 * что база действительно получает нужные строки, профиль и надгробия.
 */
import type { BackupTable } from '../db/schema.ts';
import type { BackupRow, ParsedBackup, RestoreTombstone } from './backup.ts';
import { buildRestorePlan } from './backup.ts';

/** Что нужно от хранилища, чтобы применить план замены. */
export interface RestoreTarget {
  /** Первичные ключи раздела до замены: по ним считаются удаления. */
  listIds(table: BackupTable): Promise<string[]>;
  /** Надгробия до замены: удалённое не должно «воскресать». */
  listTombstones(): Promise<Array<{ type: string; refId: string }>>;
  /** Полностью заменяет строки раздела строками копии. */
  replaceTable(table: BackupTable, rows: BackupRow[]): Promise<void>;
  /** Записывает профиль из копии. */
  writeProfile(value: BackupRow): Promise<void>;
  /** Удаляет профиль: в копии раздел kv был, а профиля в нём нет. */
  deleteProfile(): Promise<void>;
  /** Снимает прежние надгробия только управляемых разделов. */
  deleteTombstones(types: string[]): Promise<void>;
  /** Пишет надгробия для всего, что было на устройстве и не пришло из копии. */
  writeTombstones(rows: RestoreTombstone[]): Promise<void>;
}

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
 * Читает текущее состояние, строит план и применяет его к цели.
 *
 * Порядок важен: сначала заменяются разделы, затем профиль, затем надгробия.
 * Если вызывающая сторона обернёт всё это в транзакцию, при ошибке на любом
 * шаге хранилище останется в прежнем состоянии.
 */
export async function applyRestorePlan(
  backup: ParsedBackup,
  target: RestoreTarget,
  restoreAt: number = Date.now()
): Promise<RestoreResult> {
  const ids: Partial<Record<BackupTable, string[]>> = {};
  for (const name of backup.managed) ids[name] = await target.listIds(name);
  const plan = buildRestorePlan(
    backup,
    { ids, tombstones: await target.listTombstones() },
    restoreAt
  );

  for (const name of plan.managedTables) {
    await target.replaceTable(name, plan.rows[name] ?? []);
  }

  // Профиль — единственный ключ kv, который входит в копию. Остальные
  // настройки устройства (ключ API, прокси, тема) остаются как были.
  if (plan.profile.managed) {
    if (plan.profile.value) await target.writeProfile(plan.profile.value);
    else await target.deleteProfile();
  }

  // Переписываем надгробия только управляемых разделов. Надгробия разделов,
  // которых в старой копии не было (например, здоровья), не трогаем.
  if (plan.tombstoneTypes.length > 0) {
    await target.deleteTombstones([...plan.tombstoneTypes]);
  }
  if (plan.tombstones.length > 0) {
    await target.writeTombstones([...plan.tombstones]);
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
}
