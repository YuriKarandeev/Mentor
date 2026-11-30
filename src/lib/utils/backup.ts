/**
 * Резервная копия: разбор JSON, предпросмотр и чистый план восстановления.
 *
 * Здесь нет Dexie и браузера: `db/restore.ts` читает текущие ключи, отдаёт их
 * в `buildRestorePlan` и только потом одной транзакцией применяет результат.
 * Благодаря этому правила «что заменится, что сохранится» проверяются
 * обычным импортом из Node (`npm run test:backup`).
 */
import {
  BACKUP_TABLES,
  BACKUP_TOMBSTONE_TYPES,
  BACKUP_TOMBSTONES_SINCE,
  PROFILE_DOC_ID,
  SCHEMA_VERSION,
  TABLE_TOMBSTONE,
  tableForTombstone,
  type BackupTable,
  type BackupTableSpec,
  type BackupTombstoneType
} from '../db/schema.ts';
import { validDate } from './planner.ts';

export type BackupRow = Record<string, unknown>;

export interface ParsedBackup {
  version: number;
  /** ISO-дата экспорта; пустая строка, если её нет в старой копии. */
  exportedAt: string;
  tables: Partial<Record<BackupTable, BackupRow[]>>;
  ids: Partial<Record<BackupTable, string[]>>;
  counts: Record<BackupTable, number>;
  /** Разделы, которые есть в этой версии копии и будут заменены. */
  managed: BackupTable[];
  /** Разделы новее копии: их нельзя стирать, иначе старая копия потеряет данные. */
  preserved: BackupTable[];
  profileManaged: boolean;
  /** `null` — раздел kv есть, но профиля в нём нет; значит профиль надо удалить. */
  profile: BackupRow | null;
  tombstonesManaged: boolean;
  tombstones: Array<{ type: BackupTombstoneType; refId: string }>;
  warnings: string[];
}

export interface CurrentRestoreState {
  /** Первичные ключи всех таблиц до замены. */
  ids: Partial<Record<BackupTable, string[]>>;
  tombstones: Array<{ type: string; refId: string }>;
}

export interface RestoreTombstone {
  id: string;
  type: BackupTombstoneType;
  refId: string;
  deletedAt: number;
  dirty: 1;
}

export interface RestorePlan {
  restoreAt: number;
  version: number;
  managedTables: BackupTable[];
  preservedTables: BackupTable[];
  rows: Partial<Record<BackupTable, BackupRow[]>>;
  counts: Record<BackupTable, number>;
  profile: { managed: boolean; value: BackupRow | null };
  tombstones: RestoreTombstone[];
  /**
   * Типы надгробий, которые заменит восстановление. Остальные типы (например,
   * здоровье при копии версии 6) должны остаться нетронутыми.
   */
  tombstoneTypes: BackupTombstoneType[];
  warnings: string[];
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function isObject(value: unknown): value is BackupRow {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
  throw new Error(message);
}

function specOf(name: BackupTable): BackupTableSpec {
  const spec = BACKUP_TABLES.find((item) => item.name === name);
  if (!spec) fail(`Неизвестный раздел копии: ${name}`);
  return spec;
}

function createdAt(value: unknown): number {
  const stamp = Number(value);
  return Number.isFinite(stamp) && stamp > 0 ? stamp : 0;
}

function profileFields(value: BackupRow): BackupRow {
  const out = { ...value };
  out.goals = Array.isArray(value.goals)
    ? value.goals.filter((item): item is string => typeof item === 'string')
    : [];
  out.interests = Array.isArray(value.interests)
    ? value.interests.filter((item): item is string => typeof item === 'string')
    : [];
  for (const key of ['name', 'occupation', 'preferredStyle'] as const) {
    if (typeof out[key] !== 'string' || !(out[key] as string).trim()) delete out[key];
  }
  if (out.level !== 'новичок' && out.level !== 'средний' && out.level !== 'продвинутый') {
    delete out.level;
  }
  delete out.srvUpdatedAt;
  delete out.dirty;
  return out;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    fail('Не удалось прочитать JSON: файл повреждён или это не резервная копия.');
  }
}

/**
 * Разбирает файл копии и проверяет форму данных. `source` — текст JSON или
 * уже разобранное значение (удобно для тестов). Ошибки намеренно
 * пользовательские: в настройках они показываются без технического стека.
 */
export function parseBackup(source: unknown): ParsedBackup {
  const root = typeof source === 'string' ? parseJson(source) : source;
  if (!isObject(root)) fail('Корень файла копии должен быть объектом JSON.');

  const version = Number(root.version);
  if (!Number.isInteger(version) || version < 1) {
    fail('В копии нет корректной версии (`version`). Это не резервная копия приложения.');
  }
  if (version > SCHEMA_VERSION) {
    fail(
      `Копия создана более новой версией приложения (${version}), а эта поддерживает до ${SCHEMA_VERSION}. Обновите приложение.`
    );
  }

  const exportedAt = typeof root.exportedAt === 'string' ? root.exportedAt : '';
  const warnings: string[] = [];
  const tables: Partial<Record<BackupTable, BackupRow[]>> = {};
  const ids: Partial<Record<BackupTable, string[]>> = {};
  const idSets = new Map<BackupTable, Set<string>>();
  const counts = {} as Record<BackupTable, number>;
  const managed: BackupTable[] = [];
  const preserved: BackupTable[] = [];
  for (const spec of BACKUP_TABLES) counts[spec.name] = 0;

  for (const spec of BACKUP_TABLES) {
    const raw = root[spec.name];
    if (version < spec.since) {
      if (raw !== undefined) {
        warnings.push(
          `Раздел «${spec.label}» появился в более новой версии копии и останется как есть.`
        );
      }
      preserved.push(spec.name);
      continue;
    }
    if (raw === undefined) {
      fail(`В копии нет раздела «${spec.label}». Возможно, файл повреждён.`);
    }
    if (!Array.isArray(raw)) fail(`Раздел «${spec.label}» должен быть массивом.`);

    const rows: BackupRow[] = [];
    const rowIds: string[] = [];
    const seen = new Set<string>();
    for (let index = 0; index < raw.length; index += 1) {
      const item = raw[index];
      if (!isObject(item)) fail(`Раздел «${spec.label}»: запись №${index + 1} — не объект.`);
      const row: BackupRow = { ...item };
      const rawId = row[spec.idField];
      if (typeof rawId !== 'string' || !rawId.trim()) {
        fail(`Раздел «${spec.label}»: у записи №${index + 1} нет поля ${spec.idField}.`);
      }
      const id = rawId.trim();
      row[spec.idField] = id;
      if (seen.has(id)) fail(`Раздел «${spec.label}»: повторяется id «${id}».`);
      seen.add(id);

      if (spec.name === 'budgets' && !MONTH_RE.test(id)) {
        fail(`Раздел «${spec.label}»: id «${id}» должен быть месяцем «ГГГГ-ММ».`);
      }
      if ((spec.name === 'snapshots' || spec.name === 'healthDays') && validDate(id) !== id) {
        fail(`Раздел «${spec.label}»: id «${id}» должен быть датой «ГГГГ-ММ-ДД».`);
      }
      if (
        (spec.name === 'healthDays' || spec.name === 'snapshots') &&
        row.date !== undefined &&
        row.date !== id
      ) {
        fail(`Раздел «${spec.label}»: дата записи «${String(row.date)}» не совпадает с id «${id}».`);
      }

      rows.push(row);
      rowIds.push(id);
    }

    tables[spec.name] = rows;
    ids[spec.name] = rowIds;
    idSets.set(spec.name, seen);
    counts[spec.name] = rows.length;
    managed.push(spec.name);
  }

  let profileManaged = false;
  let profile: BackupRow | null = null;
  const kvRaw = root.kv;
  if (kvRaw === undefined) {
    warnings.push('В копии нет раздела kv — профиль на устройстве останется прежним.');
  } else {
    if (!Array.isArray(kvRaw)) fail('Раздел kv должен быть массивом.');
    profileManaged = true;
    let found = false;
    for (const item of kvRaw) {
      if (!isObject(item)) fail('Раздел kv: запись должна быть объектом.');
      if (item.key !== 'profile') continue;
      if (found) fail('В разделе kv профиль встречается дважды.');
      if (!isObject(item.value)) fail('Профиль в копии повреждён: значение должно быть объектом.');
      profile = profileFields(item.value);
      found = true;
    }
  }

  let tombstonesManaged = false;
  const tombstones: Array<{ type: BackupTombstoneType; refId: string }> = [];
  const tombRaw = root.tombstones;
  if (version < BACKUP_TOMBSTONES_SINCE) {
    if (tombRaw !== undefined) {
      warnings.push('Надгробия из этой версии копии не читаются: в ней их ещё не было.');
    }
  } else {
    if (!Array.isArray(tombRaw)) {
      fail('В копии нет раздела надгробий (`tombstones`). Возможно, файл повреждён.');
    }
    tombstonesManaged = true;
    const known = new Set<string>(BACKUP_TOMBSTONE_TYPES);
    const seen = new Set<string>();
    for (let index = 0; index < tombRaw.length; index += 1) {
      const item = tombRaw[index];
      if (!isObject(item)) fail(`Надгробие №${index + 1} должно быть объектом.`);
      const type = item.type;
      if (typeof type !== 'string' || !known.has(type)) {
        fail(`Надгробие №${index + 1}: неизвестный тип «${String(type)}».`);
      }
      const refId = typeof item.refId === 'string' ? item.refId.trim() : '';
      if (!refId) fail(`Надгробие №${index + 1}: нет refId.`);
      const typed = type as BackupTombstoneType;
      if (typed === 'profile' && refId !== PROFILE_DOC_ID) {
        fail(`Надгробие профиля должно ссылаться на «${PROFILE_DOC_ID}».`);
      }
      const key = `${typed}:${refId}`;
      if (seen.has(key)) fail(`Надгробие «${key}» встречается дважды.`);
      seen.add(key);

      const table = tableForTombstone(typed);
      if (table && idSets.get(table)?.has(refId)) {
        fail(`Надгробие «${key}» конфликтует с записью из той же копии.`);
      }
      if (typed === 'profile' && profile) {
        fail('Копия одновременно содержит профиль и надгробие профиля.');
      }
      tombstones.push({ type: typed, refId });
    }
  }

  return {
    version,
    exportedAt,
    tables,
    ids,
    counts,
    managed,
    preserved,
    profileManaged,
    profile,
    tombstonesManaged,
    tombstones,
    warnings
  };
}

/** Короткий отчёт для предпросмотра: без записи в базу. */
export function summarizeBackup(backup: ParsedBackup): string {
  const lines: string[] = [];
  const date = backup.exportedAt ? ` от ${backup.exportedAt.slice(0, 10)}` : '';
  lines.push(`Копия${date}, версия ${backup.version}.`);

  const parts = backup.managed.map((name) => {
    const spec = specOf(name);
    return `${spec.label}: ${backup.counts[name]}`;
  });
  lines.push(`Будет заменено — ${parts.join(' · ')}.`);

  if (backup.profileManaged) {
    lines.push(
      backup.profile
        ? 'Профиль: будет восстановлен из копии.'
        : 'Профиль: будет удалён — в копии его нет.'
    );
  } else {
    lines.push('Профиль: останется прежним — в старой копии этого раздела нет.');
  }

  if (backup.tombstonesManaged) {
    lines.push(
      `Надгробий в копии: ${backup.tombstones.length}. Для записей, которых нет в копии, будут созданы новые.`
    );
  }
  if (backup.preserved.length > 0) {
    const labels = backup.preserved.map((name) => specOf(name).label).join(', ');
    lines.push(`Не затрагивается (появилось позже копии): ${labels}.`);
  }
  if (backup.warnings.length > 0) lines.push(...backup.warnings);
  return lines.join('\n');
}

/** Приводит строку копии к виду, который безопасно писать после замены. */
function restoredRow(spec: BackupTableSpec, row: BackupRow, restoreAt: number): BackupRow {
  const out: BackupRow = { ...row };
  delete out.srvUpdatedAt;
  if (spec.name === 'memory') {
    // У памяти нет createdAt: это выжимка на тему, а не событие.
    delete out.createdAt;
  } else {
    out.createdAt = createdAt(row.createdAt) || restoreAt;
  }
  out.updatedAt = restoreAt;
  out.dirty = 1;
  if (spec.name === 'healthDays' || spec.name === 'snapshots') out.date = out[spec.idField];
  // Копии до версии 8 не знают начала проекта: пустая строка вместо undefined.
  if (spec.name === 'projects') out.startDate = validDate(out.startDate);
  return out;
}

function restoredProfile(value: BackupRow, restoreAt: number): BackupRow {
  const out = profileFields(value);
  out.updatedAt = restoreAt;
  return out;
}

function isManagedType(
  type: string,
  managedTypes: Set<BackupTombstoneType>
): type is BackupTombstoneType {
  return managedTypes.has(type as BackupTombstoneType);
}

/**
 * Собирает полный план замены. Текущие ключи читает `db/restore.ts` внутри
 * транзакции, поэтому план всегда соответствует данным на момент записи.
 */
export function buildRestorePlan(
  backup: ParsedBackup,
  current: CurrentRestoreState,
  restoreAt: number
): RestorePlan {
  const managedTables = [...backup.managed];
  const managedTypes = new Set<BackupTombstoneType>(
    managedTables.map((name) => TABLE_TOMBSTONE[name])
  );
  if (backup.profileManaged) managedTypes.add('profile');

  const backupIds = new Map<BackupTable, Set<string>>();
  for (const name of managedTables) {
    backupIds.set(name, new Set(backup.ids[name] ?? []));
  }

  const rows: Partial<Record<BackupTable, BackupRow[]>> = {};
  const counts = {} as Record<BackupTable, number>;
  for (const spec of BACKUP_TABLES) counts[spec.name] = 0;
  for (const name of managedTables) {
    const spec = specOf(name);
    const restored = (backup.tables[name] ?? []).map((row) => restoredRow(spec, row, restoreAt));
    rows[name] = restored;
    counts[name] = restored.length;
  }

  const tombstoneMap = new Map<string, RestoreTombstone>();
  const addTombstone = (type: BackupTombstoneType, refId: string): void => {
    if (!managedTypes.has(type)) return;
    const table = tableForTombstone(type);
    if (table && backupIds.get(table)?.has(refId)) return;
    if (type === 'profile' && backup.profileManaged && backup.profile) return;
    const id = `${type}:${refId}`;
    if (tombstoneMap.has(id)) return;
    tombstoneMap.set(id, { id, type, refId, deletedAt: restoreAt, dirty: 1 });
  };

  // Всё, что было на устройстве и не пришло из копии, удаляем — и в облаке тоже.
  for (const name of managedTables) {
    const restored = backupIds.get(name) ?? new Set<string>();
    for (const id of current.ids[name] ?? []) {
      if (!restored.has(id)) addTombstone(TABLE_TOMBSTONE[name], id);
    }
  }

  // Старые удаления сохраняем, иначе они «воскреснут» при следующем pull.
  for (const tomb of current.tombstones) {
    if (!isManagedType(tomb.type, managedTypes)) continue;
    addTombstone(tomb.type, tomb.refId);
  }
  if (backup.tombstonesManaged) {
    for (const tomb of backup.tombstones) addTombstone(tomb.type, tomb.refId);
  }

  // Профиль: раздел kv есть, но профиля в нём нет — значит его удалили.
  // Надгробие нужно даже если локально профиля уже нет: в облаке он может
  // остаться и вернуться при следующем pull.
  if (backup.profileManaged && !backup.profile) addTombstone('profile', PROFILE_DOC_ID);

  const tombstones = [...tombstoneMap.values()].sort((a, b) => a.id.localeCompare(b.id));
  return {
    restoreAt,
    version: backup.version,
    managedTables,
    preservedTables: [...backup.preserved],
    rows,
    counts,
    profile: {
      managed: backup.profileManaged,
      value: backup.profile ? restoredProfile(backup.profile, restoreAt) : null
    },
    tombstones,
    tombstoneTypes: [...managedTypes],
    warnings: [...backup.warnings]
  };
}




