/**
 * Схема локальной базы и формат резервной копии.
 *
 * Модуль намеренно не зависит ни от Dexie, ни от Svelte: его импортируют
 * чистые проверки (`npm run test:backup`) и `utils/backup.ts`, которые
 * собирают план восстановления без браузера.
 */

/** Версия схемы; растёт вместе с миграциями в StudyDB. */
export const SCHEMA_VERSION = 7;

/** Версия, с которой в копии появляются надгробия. */
export const BACKUP_TOMBSTONES_SINCE = 7;

/** id профиля в облаке и в надгробиях. */
export const PROFILE_DOC_ID = 'main';

/** Таблицы, которые входят в резервную копию и заменяются при восстановлении. */
export type BackupTable =
  | 'topics'
  | 'plans'
  | 'messages'
  | 'notes'
  | 'memory'
  | 'events'
  | 'tasks'
  | 'projects'
  | 'projectCards'
  | 'accounts'
  | 'categories'
  | 'transactions'
  | 'budgets'
  | 'obligations'
  | 'assets'
  | 'snapshots'
  | 'healthDays'
  | 'healthMeds';

/** Типы надгробий; `profile` не является таблицей, но тоже входит в копию. */
export type BackupTombstoneType =
  | 'topic'
  | 'plan'
  | 'message'
  | 'note'
  | 'memory'
  | 'event'
  | 'task'
  | 'project'
  | 'projectCard'
  | 'account'
  | 'category'
  | 'transaction'
  | 'budget'
  | 'obligation'
  | 'asset'
  | 'snapshot'
  | 'healthDay'
  | 'healthMed'
  | 'profile';

export interface BackupTableSpec {
  /** Имя свойства в JSON и имя таблицы Dexie. */
  name: BackupTable;
  /** Русская подпись для предпросмотра. */
  label: string;
  /** Версия схемы, с которой таблица существует. */
  since: number;
  /** Поле первичного ключа: у памяти это `topicId`. */
  idField: 'id' | 'topicId';
  /** Тип надгробия, который относится к таблице. */
  tombstone: Exclude<BackupTombstoneType, 'profile'>;
}

/**
 * Порядок совпадает с порядком таблиц в `StudyDB`: так предпросмотр
 * и запись идут предсказуемо, а тесты не зависят от перестановок.
 */
export const BACKUP_TABLES: BackupTableSpec[] = [
  { name: 'topics', label: 'Темы', since: 1, idField: 'id', tombstone: 'topic' },
  { name: 'plans', label: 'Планы', since: 1, idField: 'id', tombstone: 'plan' },
  { name: 'messages', label: 'Сообщения чата', since: 1, idField: 'id', tombstone: 'message' },
  { name: 'notes', label: 'Конспекты', since: 1, idField: 'id', tombstone: 'note' },
  { name: 'memory', label: 'Память тем', since: 2, idField: 'topicId', tombstone: 'memory' },
  { name: 'events', label: 'События', since: 3, idField: 'id', tombstone: 'event' },
  { name: 'tasks', label: 'Дела', since: 4, idField: 'id', tombstone: 'task' },
  { name: 'projects', label: 'Проекты', since: 6, idField: 'id', tombstone: 'project' },
  {
    name: 'projectCards',
    label: 'Карточки проектов',
    since: 6,
    idField: 'id',
    tombstone: 'projectCard'
  },
  { name: 'accounts', label: 'Счета', since: 5, idField: 'id', tombstone: 'account' },
  { name: 'categories', label: 'Категории', since: 5, idField: 'id', tombstone: 'category' },
  {
    name: 'transactions',
    label: 'Операции',
    since: 5,
    idField: 'id',
    tombstone: 'transaction'
  },
  { name: 'budgets', label: 'Бюджеты месяцев', since: 5, idField: 'id', tombstone: 'budget' },
  { name: 'obligations', label: 'Платежи', since: 5, idField: 'id', tombstone: 'obligation' },
  { name: 'assets', label: 'Активы', since: 5, idField: 'id', tombstone: 'asset' },
  { name: 'snapshots', label: 'Снимки капитала', since: 5, idField: 'id', tombstone: 'snapshot' },
  { name: 'healthDays', label: 'Дни здоровья', since: 7, idField: 'id', tombstone: 'healthDay' },
  { name: 'healthMeds', label: 'Лекарства', since: 7, idField: 'id', tombstone: 'healthMed' }
];

export const TABLE_TOMBSTONE = Object.fromEntries(
  BACKUP_TABLES.map((spec) => [spec.name, spec.tombstone])
) as Record<BackupTable, Exclude<BackupTombstoneType, 'profile'>>;

export const TOMBSTONE_TABLE = Object.fromEntries(
  BACKUP_TABLES.map((spec) => [spec.tombstone, spec.name])
) as Record<Exclude<BackupTombstoneType, 'profile'>, BackupTable>;

/** Все типы надгробий, которые принимает новая копия. */
export const BACKUP_TOMBSTONE_TYPES: BackupTombstoneType[] = [
  ...BACKUP_TABLES.map((spec) => spec.tombstone),
  'profile'
];

/** Таблица, к которой относится надгробие; у профиля своей таблицы нет. */
export function tableForTombstone(type: BackupTombstoneType): BackupTable | null {
  return type === 'profile' ? null : TOMBSTONE_TABLE[type];
}
