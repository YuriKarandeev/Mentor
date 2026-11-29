/**
 * Разбор JSON-копии «Ассистента» — чистые функции без Dexie.
 *
 * Экспорт «Ассистента» — это `{ app: 'planer', schema: 3, state: {...} }`.
 * В состоянии лежат календарь (`events`), дела (`tasks`), проекты с подзадачами
 * (`projects`), свободные карточки канбана (`kanbanCards`), а также работы,
 * программы, чат, здоровье и лекарства. Разбор посекционный: отсутствие секции —
 * не ошибка, поэтому копия без календаря тоже принимается.
 * Приведение старого формата к новому — в `planAssistantImport`, запись в базу —
 * в `sync/import-assistant.ts`. «Голое» состояние (как в localStorage старого
 * браузера) принимается наравне с файлом копии.
 */
import {
  AI_MAX_NOTES,
  AI_MAX_TITLE,
  PROJECT_COLUMNS,
  formatDateRu,
  localDate,
  localTime,
  text,
  todayIso,
  validDate,
  validTime,
  type ProjectColumn
} from './planner.ts';
import {
  CARD_MAX_NOTES,
  CARD_MAX_TITLE,
  PROJECT_MAX_NOTES,
  PROJECT_MAX_TITLE,
  type CardColumn
} from './projects.ts';
import { TASK_MAX_NOTES, TASK_MAX_TITLE } from './tasks.ts';
import {
  HEALTH_SLOTS as HEALTH_SLOT_DEFS,
  HEALTH_STATE_LABELS,
  healthStateLabel,
  normalizeHealthDose,
  normalizeHealthMarks,
  normalizeHealthSlot,
  normalizeHealthState,
  type HealthMarks,
  type HealthSlot
} from './health.ts';

export { HEALTH_STATE_LABELS };
export const HEALTH_SLOTS = HEALTH_SLOT_DEFS;

/**
 * Аварийный предел глубины: защищает от повреждённого JSON с бесконечной
 * вложенностью. Обычные 8–16 уровней переносятся полностью.
 */
export const SUBTASK_MAX_DEPTH = 64;
/** Увлечение — короткая метка («dj», «code»), а не текст. */
const HOBBY_MAX = 40;
/** Проект для карточек, у которых в «Ассистенте» не было доски. */
export const FREE_CARDS_PROJECT = 'Из «Ассистента»';
/** Проект для дел без срока: в новом расписании им нужна хотя бы колонка. */
export const NO_DATE_PROJECT = 'Без срока';
/** Метка всех архивных заметок: по ней библиотека показывает раздел «Архив». */
export const ASSISTANT_ARCHIVE_TAG = 'ассистент';
/** Заголовок единственной заметки с дневником здоровья и справочником лекарств. */
export const HEALTH_ARCHIVE_TITLE = 'Дневник здоровья «Ассистента»';

export interface AssistantEvent {
  id: string;
  title: string;
  date: string;
  time: string;
  endTime: string;
  allDay: boolean;
  notes: string;
  createdAt: number;
  updatedAt: number;
}

/** Дело старого приложения: один срок (`deadline`) и флаг выполнения. */
export interface AssistantTask {
  id: string;
  title: string;
  /** «ГГГГ-ММ-ДД» или пустая строка, если срока не было. */
  dueDate: string;
  done: boolean;
  hobby: string;
  createdAt: number;
  updatedAt: number;
}

/** Подзадача проекта: в старом канбане это карточка со своей колонкой. */
export interface AssistantSubtask {
  id: string;
  title: string;
  dueDate: string;
  column: ProjectColumn;
  /** Флаг важнее колонки: выполненная подзадача должна попасть в «Готово». */
  done: boolean;
  hobby: string;
  subtasks: AssistantSubtask[];
  createdAt: number;
  updatedAt: number;
}

export interface AssistantProject {
  id: string;
  title: string;
  column: ProjectColumn;
  hobby: string;
  subtasks: AssistantSubtask[];
  createdAt: number;
  updatedAt: number;
}

/** Карточка старого канбана; `taskId` заполнен, если карточка — зеркало дела. */
export interface AssistantCard {
  id: string;
  title: string;
  column: ProjectColumn;
  taskId: string;
  hobby: string;
  /** Порядок в исходном массиве: нужен для восстановления колонки. */
  order: number;
  createdAt: number;
  updatedAt: number;
}

/** Записанная работа: название, дата записи и необязательная ссылка. */
export interface AssistantWork {
  id: string;
  title: string;
  date: string;
  url: string;
}

/** Программа обучения: плоский список без шагов, только статус и ссылка. */
export interface AssistantProgram {
  id: string;
  title: string;
  url: string;
  done: boolean;
  createdAt: number;
  updatedAt: number;
}

/** Один день дневника здоровья: состояние и отметки приёма по слотам. */
export interface AssistantHealthDay {
  date: string;
  /** Одно из `HEALTH_STATE_LABELS`; пустая строка — состояние не отмечено. */
  state: string;
  meds: Record<string, boolean>;
  updatedAt: number;
}

/** Препарат из старого справочника лекарств. */
export interface AssistantMed {
  id: string;
  name: string;
  doseMg: number;
  slot: string;
  active: boolean;
  createdAt: number;
  updatedAt: number;
}

/** Сообщение старого чата: текст, время и подписи предложенных изменений. */
export interface AssistantChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  at: number;
  /** `applied` / `rejected` / `pending` — важен для истории архива. */
  status: string;
  /** Человеческие подписи действий, которые старый помощник предлагал. */
  lines: string[];
}

/** Надгробия старого приложения, сгруппированные по типу. */
export interface AssistantTombstones {
  events: string[];
  tasks: string[];
  projects: string[];
  cards: string[];
  /** Все удалённые подзадачи: пути в старом состоянии различаются по проектам. */
  subtasks: string[];
  works: string[];
  programs: string[];
  messages: string[];
  total: number;
}

/** Сколько записей было в каждой секции — до фильтрации и разбора. */
export interface AssistantSourceCounts {
  events: number;
  tasks: number;
  projects: number;
  cards: number;
  healthDays: number;
  meds: number;
  works: number;
  programs: number;
  messages: number;
  tombstones: number;
}

/** Дополнительные секции: могут стать архивом или остаться только в отчёте. */
export interface AssistantUnsupported {
  healthDays: number;
  meds: number;
  works: number;
  programs: number;
  messages: number;
}

export interface ParsedAssistantBackup {
  events: AssistantEvent[];
  tasks: AssistantTask[];
  projects: AssistantProject[];
  cards: AssistantCard[];
  /** Записанные работы: переносятся в библиотеку архивными заметками. */
  works: AssistantWork[];
  /** Программы обучения: становятся отдельными проектами. */
  programs: AssistantProgram[];
  /** Дневник здоровья по дням. */
  healthDays: AssistantHealthDay[];
  /** Справочник лекарств. */
  meds: AssistantMed[];
  /** Сообщения старого чата: только для архива, не в чат наставника. */
  messages: AssistantChatMessage[];
  /** Сколько элементов не похожи на запись (суммарно по всем секциям). */
  invalid: number;
  /** Сколько записей отброшено из-за надгробий старого приложения. */
  skippedTombstones: number;
  /** Сколько полей пришлось обрезать по лимитам нового приложения. */
  truncated: number;
  tombstones: AssistantTombstones;
  sourceCounts: AssistantSourceCounts;
  unsupported: AssistantUnsupported;
  /** `app` из файла — для сообщения пользователю. */
  source: string;
}

/** Счётчики разбора: мусор, обрезка и надгробия считаются отдельно. */
interface Counter {
  invalid: number;
  truncated: number;
  tombstoned: number;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Время старого приложения: число миллисекунд или ISO-строка.
 * `Number('2026-11-27T…')` даёт NaN — именно из-за этого раньше терялся
 * `createdAt` событий.
 */
export function legacyTime(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : 0;
  if (typeof value !== 'string' || !value.trim()) return 0;
  const raw = value.trim();
  // Старое приложение могло сохранить число строкой — это не ISO-дата.
  if (/^\d+$/.test(raw)) {
    const numeric = Number(raw);
    return Number.isFinite(numeric) && numeric > 0 ? numeric : 0;
  }
  const ms = Date.parse(raw);
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

/** Короткий стабильный хеш FNV-1a: нужен для id без старого идентификатора. */
export function stableHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function safePart(value: string): string {
  return (
    text(value)
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'item'
  );
}

/**
 * Детерминированный id для записи, перенесённой из «Ассистента».
 * Повторный импорт того же файла находит ту же строку, а не создаёт дубль.
 */
export function legacyRecordId(source: string, entity: string, oldId: string): string {
  const raw = text(oldId) || 'empty';
  return `legacy-${safePart(source || 'assistant')}-${safePart(entity)}-${safePart(raw)}-${stableHash(raw)}`;
}

/** Фиксированный id служебных проектов: название может совпасть с проектом пользователя. */
export function fixedLegacyId(source: string, entity: string, name: string): string {
  return `legacy-${safePart(source || 'assistant')}-${safePart(entity)}-fixed-${stableHash(name)}`;
}

/** Обрезает поле и считает, что именно не поместилось в лимит. */
function clipped(value: unknown, max: number, counter: Counter): string {
  const raw = text(value);
  const out = text(value, max);
  if (out.length < raw.length) counter.truncated += 1;
  return out;
}

function stringKeys(value: unknown): string[] {
  const record = asRecord(value);
  return record ? Object.keys(record) : [];
}

/** Разбирает `state.tombstones` старого приложения по путям. */
export function parseAssistantTombstones(value: unknown): AssistantTombstones {
  const out: AssistantTombstones = {
    events: [],
    tasks: [],
    projects: [],
    cards: [],
    subtasks: [],
    works: [],
    programs: [],
    messages: [],
    total: 0
  };
  const root = asRecord(value);
  if (!root) return out;
  for (const [path, bucket] of Object.entries(root)) {
    const ids = stringKeys(bucket);
    if (ids.length === 0) continue;
    out.total += ids.length;
    if (path === 'events') out.events.push(...ids);
    else if (path === 'tasks') out.tasks.push(...ids);
    else if (path === 'projects') out.projects.push(...ids);
    else if (path === 'kanbanCards') out.cards.push(...ids);
    else if (path === 'works') out.works.push(...ids);
    else if (path === 'programs') out.programs.push(...ids);
    else if (path === 'messages') out.messages.push(...ids);
    else if (path.startsWith('projects/') && path.endsWith('/subtasks')) out.subtasks.push(...ids);
  }
  return out;
}

/** Достаёт состояние из файла копии или «голого» state. */
export function assistantState(raw: unknown): Record<string, unknown> {
  const root = asRecord(raw);
  if (!root) throw new Error('Файл не похож на копию «Ассистента»');
  const nested = asRecord(root.state);
  return nested ?? root;
}

/** Колонка старого канбана: неизвестное значение считаем идеей. */
function projectColumn(value: unknown): ProjectColumn {
  const raw = typeof value === 'string' ? value : '';
  return (PROJECT_COLUMNS as string[]).includes(raw) ? (raw as ProjectColumn) : 'idea';
}

/** Секция состояния: не массив и не список — это мусор, а не повод падать. */
function listOf(state: Record<string, unknown>, key: string, counter: Counter): unknown[] {
  if (!(key in state)) return [];
  const value = state[key];
  if (Array.isArray(value)) return value;
  counter.invalid += 1;
  return [];
}

/** Старый id или стабильная замена; повтор внутри секции получает суффикс. */
function uniqueLegacyId(raw: unknown, fallback: string, seen: Set<string>): string {
  const base = text(raw) || fallback;
  let candidate = base;
  let n = 2;
  while (seen.has(candidate)) {
    candidate = `${base}#${n}`;
    n += 1;
  }
  seen.add(candidate);
  return candidate;
}

/** Ссылка из старого приложения: в заметку и цитаты пускаем только http(s). */
export function safeUrl(value: unknown): string {
  const raw = text(value);
  if (!raw) return '';
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : '';
  } catch {
    return '';
  }
}

/** Дата старой записи → локальное время для `createdAt` заметки. */
export function dateAtNoon(value: unknown): number {
  const date = validDate(value);
  if (!date) return 0;
  const ms = new Date(`${date}T12:00:00`).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Текст, в котором важны переводы строк: `text()` схлопывает пробелы и
 * уничтожил бы структуру чата. Предел защищает базу от гигантского сообщения.
 */
function preservedText(value: unknown, max: number): string {
  if (value === null || value === undefined) return '';
  const raw = String(value).replace(/\r\n?/g, '\n').trim();
  return raw.length > max ? raw.slice(0, max).trim() : raw;
}

/** Доза лекарства: старый справочник ограничивал её 1000 мг. */
function doseMg(value: unknown): number {
  return normalizeHealthDose(value);
}

/** Слот приёма: неизвестное значение становится «утром», как в старом коде. */
function medSlot(value: unknown): HealthSlot {
  return normalizeHealthSlot(value);
}

/** Состояние здоровья: неизвестное значение не подписываем, но день сохраняем. */
function healthState(value: unknown): string {
  return normalizeHealthState(value);
}

/**
 * Отметки приёма: новый объект `meds` главнее старых флагов. В ранних
 * копиях «Ассистента» были только `medMorning` и `medEvening`.
 */
function healthSlots(source: Record<string, unknown>): HealthMarks {
  const stored = asRecord(source.meds);
  const marks = normalizeHealthMarks(stored);
  if (!stored) {
    marks.morning = source.medMorning === true;
    marks.evening = source.medEvening === true;
  }
  return marks;
}

function parseEvents(items: unknown[], counter: Counter, tombstones: Set<string>): AssistantEvent[] {
  const events: AssistantEvent[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const source = asRecord(item);
    if (!source) {
      counter.invalid += 1;
      continue;
    }
    const title = clipped(source.title, AI_MAX_TITLE, counter);
    const date = validDate(source.date);
    if (!title || !date) {
      counter.invalid += 1;
      continue;
    }
    const id = uniqueLegacyId(
      source.id,
      `event-${stableHash(`${title}|${date}|${text(source.time)}`)}`,
      seen
    );
    if (tombstones.has(id)) {
      counter.tombstoned += 1;
      continue;
    }
    const time = validTime(source.time);
    const allDay = source.allDay === true || !time;
    const endTime = allDay ? '' : validTime(source.endTime);
    const createdAt = legacyTime(source.createdAt);
    events.push({
      id,
      title,
      date,
      time: allDay ? '' : time,
      endTime: endTime && endTime > time ? endTime : '',
      allDay,
      notes: clipped(source.notes, AI_MAX_NOTES, counter),
      createdAt,
      updatedAt: legacyTime(source.updatedAt) || createdAt
    });
  }
  return events;
}

function parseTasks(items: unknown[], counter: Counter, tombstones: Set<string>): AssistantTask[] {
  const tasks: AssistantTask[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const source = asRecord(item);
    if (!source) {
      counter.invalid += 1;
      continue;
    }
    const title = clipped(source.title, TASK_MAX_TITLE, counter);
    if (!title) {
      counter.invalid += 1;
      continue;
    }
    const id = uniqueLegacyId(
      source.id,
      `task-${stableHash(`${title}|${text(source.deadline)}|${source.done === true}`)}`,
      seen
    );
    if (tombstones.has(id)) {
      counter.tombstoned += 1;
      continue;
    }
    const createdAt = legacyTime(source.createdAt);
    tasks.push({
      id,
      title,
      dueDate: validDate(source.deadline),
      done: source.done === true,
      hobby: clipped(source.hobby, HOBBY_MAX, counter),
      createdAt,
      updatedAt: legacyTime(source.updatedAt) || createdAt
    });
  }
  return tasks;
}

function parseSubtasks(
  items: unknown[],
  depth: number,
  counter: Counter,
  seen: Set<string>,
  tombstones: Set<string>,
  parentPath: string
): AssistantSubtask[] {
  const out: AssistantSubtask[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const source = asRecord(item);
    if (!source) {
      counter.invalid += 1;
      continue;
    }
    const title = clipped(source.title, CARD_MAX_TITLE, counter);
    if (!title) {
      counter.invalid += 1;
      continue;
    }
    const id = uniqueLegacyId(
      source.id,
      `subtask-${stableHash(`${parentPath}|${title}`)}`,
      seen
    );
    if (tombstones.has(id)) {
      counter.tombstoned += 1;
      continue;
    }
    let nested: AssistantSubtask[] = [];
    if (source.subtasks !== undefined) {
      if (!Array.isArray(source.subtasks)) {
        counter.invalid += 1;
      } else if (source.subtasks.length > 0) {
        if (depth >= SUBTASK_MAX_DEPTH) {
          counter.invalid += 1;
        } else {
          nested = parseSubtasks(
            source.subtasks,
            depth + 1,
            counter,
            seen,
            tombstones,
            `${parentPath}/${id}`
          );
        }
      }
    }
    const createdAt = legacyTime(source.createdAt);
    out.push({
      id,
      title,
      dueDate: validDate(source.deadline),
      column: projectColumn(source.column),
      done: source.done === true,
      hobby: clipped(source.hobby, HOBBY_MAX, counter),
      subtasks: nested,
      createdAt,
      updatedAt: legacyTime(source.updatedAt) || createdAt
    });
  }
  return out;
}

function parseProjects(
  items: unknown[],
  counter: Counter,
  tombstones: Set<string>,
  subtaskTombstones: Set<string>
): AssistantProject[] {
  const projects: AssistantProject[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const source = asRecord(item);
    if (!source) {
      counter.invalid += 1;
      continue;
    }
    const title = clipped(source.title, PROJECT_MAX_TITLE, counter);
    if (!title) {
      counter.invalid += 1;
      continue;
    }
    const id = uniqueLegacyId(
      source.id,
      `project-${stableHash(`${title}|${text(source.column)}`)}`,
      seen
    );
    if (tombstones.has(id)) {
      counter.tombstoned += 1;
      continue;
    }
    let subtasks: AssistantSubtask[] = [];
    if (source.subtasks !== undefined) {
      if (!Array.isArray(source.subtasks)) {
        counter.invalid += 1;
      } else {
        subtasks = parseSubtasks(
          source.subtasks,
          1,
          counter,
          seen,
          subtaskTombstones,
          `projects/${id}/subtasks`
        );
      }
    }
    const createdAt = legacyTime(source.createdAt);
    projects.push({
      id,
      title,
      column: projectColumn(source.column),
      hobby: clipped(source.hobby, HOBBY_MAX, counter),
      subtasks,
      createdAt,
      updatedAt: legacyTime(source.updatedAt) || createdAt
    });
  }
  return projects;
}

function parseCards(items: unknown[], counter: Counter, tombstones: Set<string>): AssistantCard[] {
  const cards: AssistantCard[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const source = asRecord(item);
    if (!source) {
      counter.invalid += 1;
      continue;
    }
    const title = clipped(source.title, CARD_MAX_TITLE, counter);
    if (!title) {
      counter.invalid += 1;
      continue;
    }
    const id = uniqueLegacyId(
      source.id,
      `card-${stableHash(`${title}|${text(source.column)}|${text(source.taskId)}`)}`,
      seen
    );
    if (tombstones.has(id)) {
      counter.tombstoned += 1;
      continue;
    }
    const createdAt = legacyTime(source.createdAt);
    cards.push({
      id,
      title,
      column: projectColumn(source.column),
      taskId: text(source.taskId),
      hobby: clipped(source.hobby, HOBBY_MAX, counter),
      order: index,
      createdAt,
      updatedAt: legacyTime(source.updatedAt) || createdAt
    });
  }
  return cards;
}

function parseWorks(items: unknown[], counter: Counter, tombstones: Set<string>): AssistantWork[] {
  const works: AssistantWork[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const source = asRecord(item);
    if (!source) {
      counter.invalid += 1;
      continue;
    }
    const title = clipped(source.title, CARD_MAX_TITLE, counter);
    if (!title) {
      counter.invalid += 1;
      continue;
    }
    const date = validDate(source.date);
    const id = uniqueLegacyId(
      source.id,
      `work-${stableHash(`${title}|${date}|${text(source.url)}`)}`,
      seen
    );
    if (tombstones.has(id)) {
      counter.tombstoned += 1;
      continue;
    }
    works.push({ id, title, date, url: safeUrl(source.url) });
  }
  return works;
}

function parsePrograms(
  items: unknown[],
  counter: Counter,
  tombstones: Set<string>
): AssistantProgram[] {
  const programs: AssistantProgram[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const source = asRecord(item);
    if (!source) {
      counter.invalid += 1;
      continue;
    }
    const title = clipped(source.title, PROJECT_MAX_TITLE, counter);
    if (!title) {
      counter.invalid += 1;
      continue;
    }
    const id = uniqueLegacyId(
      source.id,
      `program-${stableHash(`${title}|${source.done === true}`)}`,
      seen
    );
    if (tombstones.has(id)) {
      counter.tombstoned += 1;
      continue;
    }
    const createdAt = legacyTime(source.createdAt);
    programs.push({
      id,
      title,
      url: safeUrl(source.url),
      done: source.done === true,
      createdAt,
      updatedAt: legacyTime(source.updatedAt) || createdAt
    });
  }
  return programs;
}

function parseHealthDays(value: unknown, counter: Counter): AssistantHealthDay[] {
  const root = asRecord(value);
  if (!root) {
    if (value !== undefined) counter.invalid += 1;
    return [];
  }
  const days: AssistantHealthDay[] = [];
  for (const [key, raw] of Object.entries(root)) {
    const date = validDate(key);
    const source = asRecord(raw);
    if (!date || !source) {
      counter.invalid += 1;
      continue;
    }
    days.push({
      date,
      state: healthState(source.state),
      meds: healthSlots(source),
      updatedAt: legacyTime(source.updatedAt)
    });
  }
  return days.sort((a, b) => a.date.localeCompare(b.date));
}

function parseMeds(items: unknown[], counter: Counter): AssistantMed[] {
  const meds: AssistantMed[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const source = asRecord(item);
    if (!source) {
      counter.invalid += 1;
      continue;
    }
    const name = clipped(source.name, 60, counter);
    if (!name) {
      counter.invalid += 1;
      continue;
    }
    const id = uniqueLegacyId(
      source.id,
      `med-${stableHash(`${name}|${text(source.slot)}|${doseMg(source.doseMg)}`)}`,
      seen
    );
    const createdAt = legacyTime(source.createdAt);
    meds.push({
      id,
      name,
      doseMg: doseMg(source.doseMg),
      slot: medSlot(source.slot),
      active: source.active !== false,
      createdAt,
      updatedAt: legacyTime(source.updatedAt) || createdAt
    });
  }
  return meds;
}

/** Текст сообщения чата: переводы строк важны, поэтому не пропускаем через `text()`. */
const CHAT_MESSAGE_MAX = 20_000;

function parseMessages(
  items: unknown[],
  counter: Counter,
  tombstones: Set<string>
): AssistantChatMessage[] {
  const messages: AssistantChatMessage[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const source = asRecord(item);
    if (!source) {
      counter.invalid += 1;
      continue;
    }
    const body = preservedText(source.text, CHAT_MESSAGE_MAX);
    if (!body) {
      counter.invalid += 1;
      continue;
    }
    if (String(source.text).length > CHAT_MESSAGE_MAX) counter.truncated += 1;
    const role = source.role === 'user' ? 'user' : 'assistant';
    const at = legacyTime(source.at);
    const id = uniqueLegacyId(
      source.id,
      `message-${stableHash(`${role}|${at}|${body.slice(0, 120)}`)}`,
      seen
    );
    if (tombstones.has(id)) {
      counter.tombstoned += 1;
      continue;
    }
    const lines = Array.isArray(source.aiLines)
      ? source.aiLines.map((line) => text(line, 300)).filter(Boolean).slice(0, 20)
      : [];
    messages.push({
      id,
      role,
      text: body,
      at,
      status: text(source.aiStatus, 20),
      lines
    });
  }
  return messages.sort((a, b) => (a.at || 0) - (b.at || 0));
}

/**
 * Разбор уже распарсенного JSON. Бросает понятную ошибку, только если в файле
 * нет ни одной известной секции: копия без календаря — это всё ещё копия.
 */
export function parseAssistantBackup(raw: unknown): ParsedAssistantBackup {
  const state = assistantState(raw);
  const known = [
    'events',
    'tasks',
    'projects',
    'kanbanCards',
    'health',
    'meds',
    'works',
    'programs',
    'messages'
  ];
  if (!known.some((key) => key in state)) {
    throw new Error('В файле нет событий, дел или проектов «Ассистента»');
  }

  const counter: Counter = { invalid: 0, truncated: 0, tombstoned: 0 };
  const root = asRecord(raw);
  const source = root && typeof root.app === 'string' ? root.app : 'assistant';
  const tombstones = parseAssistantTombstones(state.tombstones);
  const countList = (key: string) => (Array.isArray(state[key]) ? state[key].length : 0);
  const healthDays = Object.keys(asRecord(state.health) ?? {}).length;
  const sourceCounts: AssistantSourceCounts = {
    events: countList('events'),
    tasks: countList('tasks'),
    projects: countList('projects'),
    cards: countList('kanbanCards'),
    healthDays,
    meds: countList('meds'),
    works: countList('works'),
    programs: countList('programs'),
    messages: countList('messages'),
    tombstones: tombstones.total
  };
  return {
    events: parseEvents(listOf(state, 'events', counter), counter, new Set(tombstones.events)),
    tasks: parseTasks(listOf(state, 'tasks', counter), counter, new Set(tombstones.tasks)),
    projects: parseProjects(
      listOf(state, 'projects', counter),
      counter,
      new Set(tombstones.projects),
      new Set(tombstones.subtasks)
    ),
    cards: parseCards(listOf(state, 'kanbanCards', counter), counter, new Set(tombstones.cards)),
    works: parseWorks(listOf(state, 'works', counter), counter, new Set(tombstones.works)),
    programs: parsePrograms(listOf(state, 'programs', counter), counter, new Set(tombstones.programs)),
    healthDays: parseHealthDays(state.health, counter),
    meds: parseMeds(listOf(state, 'meds', counter), counter),
    messages: parseMessages(listOf(state, 'messages', counter), counter, new Set(tombstones.messages)),
    invalid: counter.invalid,
    skippedTombstones: counter.tombstoned,
    truncated: counter.truncated,
    tombstones,
    sourceCounts,
    unsupported: {
      healthDays: sourceCounts.healthDays,
      meds: sourceCounts.meds,
      works: sourceCounts.works,
      programs: sourceCounts.programs,
      messages: sourceCounts.messages
    },
    source
  };
}

/* --------------------------------------------------------------- план импорта */

/** Дело, готовое к записи в `tasks`: расписание уже приведено к новому формату. */
export interface AssistantTaskDraft {
  /** Детерминированный id: повторный импорт не создаёт дубль. */
  legacyId: string;
  title: string;
  notes: string;
  onceDate: string;
  /** Дата отметки «сделано» («ГГГГ-ММ-ДД») или пустая строка. */
  doneDate: string;
  /** Ключ дедупликации: срок + название. */
  key: string;
  createdAt: number;
  updatedAt: number;
}

/** Карточка, готовая к записи в `projectCards`. */
export interface AssistantCardDraft {
  legacyId: string;
  title: string;
  notes: string;
  column: CardColumn;
  dueDate: string;
  /** Место внутри колонки: сохраняет порядок старого канбана. */
  order: number;
  /** Ключ дедупликации внутри проекта: название + колонка. */
  key: string;
  createdAt: number;
  updatedAt: number;
}

export interface AssistantProjectDraft {
  legacyId: string;
  title: string;
  notes: string;
  status: 'active' | 'paused' | 'done';
  createdAt: number;
  updatedAt: number;
  cards: AssistantCardDraft[];
  /** Откуда проект: помогает отчёту не смешивать старые доски и программы. */
  kind?: 'project' | 'program' | 'backlog' | 'free-cards';
}

/** Архивная заметка: работа, чат или дневник здоровья. */
export interface AssistantNoteDraft {
  legacyId: string;
  title: string;
  /** Markdown без схлопывания пробелов: переводы строк здесь значимы. */
  md: string;
  source: 'chat' | 'manual';
  tags: string[];
  /** Ссылки для карточки заметки; пустой массив — ссылок нет. */
  citations: Array<{ url: string; title?: string }>;
  createdAt: number;
  updatedAt: number;
  kind: 'work' | 'chat' | 'health';
}

/** Лекарство, готовое к записи: детерминированный id для повторного импорта. */
export interface AssistantHealthMedDraft extends AssistantMed {
  legacyId: string;
}

export interface AssistantImportPlan {
  events: AssistantEvent[];
  tasks: AssistantTaskDraft[];
  /** Дела без срока: по умолчанию становятся карточками проекта «Без срока». */
  backlog: AssistantTaskDraft[];
  projects: AssistantProjectDraft[];
  /** Программы обучения: переносятся отдельными проектами. */
  programs: AssistantProjectDraft[];
  /** Архивные заметки: работы, чат, здоровье — по выбранным опциям. */
  notes: AssistantNoteDraft[];
  /** Дни здоровья для раздела «Здоровье» (режим `health: 'module'`). */
  healthDays: AssistantHealthDay[];
  /** Справочник лекарств для раздела «Здоровье». */
  healthMeds: AssistantHealthMedDraft[];
  /** Что не переносится и почему — для сообщения в настройках. */
  skipped: {
    /** Дела без срока, если выбран режим `skip`; в режиме backlog — 0. */
    tasksWithoutDate: number;
    /** Карточки-зеркала дел: дело уже перенесено, дубль не нужен. */
    mirroredCards: number;
    /** Зеркало ссылается на дело, которого нет в копии; карточка сохранена. */
    orphanMirrors: number;
    /** Записи, скрытые надгробиями старого приложения. */
    tombstones: number;
  };
  invalid: number;
  truncated: number;
  sourceCounts: AssistantSourceCounts;
  unsupported: AssistantUnsupported;
  warnings: string[];
  source: string;
}

export interface AssistantImportOptions {
  /** Дата для отметки «сделано» у дел без срока. */
  today?: string;
  /**
   * `backlog` (по умолчанию) переносит дела без срока в проект «Без срока»;
   * `skip` оставляет их только в отчёте.
   */
  tasksWithoutDate?: 'backlog' | 'skip';
  /** Работы: `notes` (по умолчанию) — архивные заметки, `skip` — только отчёт. */
  works?: 'notes' | 'skip';
  /** Программы: `projects` (по умолчанию) — отдельные проекты, `skip` — отчёт. */
  programs?: 'projects' | 'skip';
  /** Чат: `archive` (по умолчанию) — заметки, `skip` — не переносить. */
  messages?: 'archive' | 'skip';
  /**
   * Здоровье: `module` (по умолчанию) — записи в разделе «Здоровье»,
   * `archive` — одна заметка с таблицами (старое поведение), `skip` — отчёт.
   */
  health?: 'module' | 'archive' | 'skip';
}

/** Старая колонка → колонка нового канбана: «идея» и «план» живут в «Надо». */
function cardColumn(column: ProjectColumn): CardColumn {
  if (column === 'progress') return 'doing';
  if (column === 'done') return 'done';
  return 'todo';
}

/** Статус проекта: завершённая колонка — завершённый проект, идея — пауза. */
function projectStatus(column: ProjectColumn): 'active' | 'paused' | 'done' {
  if (column === 'done') return 'done';
  if (column === 'idea') return 'paused';
  return 'active';
}

/** Увлечение хранится пометкой в заметках: отдельного поля в новых моделях нет. */
function hobbyNotes(hobby: string, max: number): string {
  return hobby ? text(`Увлечение: ${hobby}`, max) : '';
}

/** Ключ дедупликации дела: тот же срок и то же название — то же дело. */
export function assistantTaskKey(onceDate: string, title: string): string {
  return `${onceDate}|${title.trim().toLowerCase()}`;
}

function noteParts(...parts: string[]): string {
  return parts.filter(Boolean).join('; ');
}

function cardDraft(
  source: string,
  projectId: string,
  item: {
    id: string;
    title: string;
    notes: string;
    dueDate: string;
    createdAt: number;
    updatedAt: number;
  },
  column: CardColumn,
  order: number
): AssistantCardDraft {
  return {
    legacyId: legacyRecordId(source, 'card', `${projectId}:${item.id}`),
    title: item.title,
    notes: text(item.notes, CARD_MAX_NOTES),
    column,
    dueDate: validDate(item.dueDate),
    order,
    key: `${item.title.trim().toLowerCase()}|${column}`,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt
  };
}

/**
 * Подзадачи всех уровней становятся карточками; вложенность остаётся в заметке.
 * Порядок считается отдельно по каждой колонке — так же, как его хранит новый
 * канбан, поэтому исходная последовательность не теряется.
 */
function flattenSubtasks(
  items: AssistantSubtask[],
  source: string,
  projectId: string,
  parent = '',
  out: AssistantCardDraft[] = [],
  orders: Record<CardColumn, number> = { todo: 0, doing: 0, done: 0 }
): AssistantCardDraft[] {
  for (const item of items) {
    const column: CardColumn = item.done ? 'done' : cardColumn(item.column);
    const notes = noteParts(
      parent ? `Внутри «${parent}»` : '',
      hobbyNotes(item.hobby, CARD_MAX_NOTES)
    );
    out.push(
      cardDraft(
        source,
        projectId,
        {
          id: item.id,
          title: item.title,
          notes,
          dueDate: item.dueDate,
          createdAt: item.createdAt,
          updatedAt: item.updatedAt
        },
        column,
        orders[column]
      )
    );
    orders[column] += 1;
    flattenSubtasks(item.subtasks, source, projectId, item.title, out, orders);
  }
  return out;
}

/** Дата и время сообщения старого чата для заголовка архивной заметки. */
function chatStamp(at: number): string {
  if (!at) return 'без даты';
  return `${formatDateRu(localDate(at))}, ${localTime(at)}`;
}

function workNote(source: string, work: AssistantWork): AssistantNoteDraft {
  const created = dateAtNoon(work.date);
  const lines = ['Работа из «Ассистента».'];
  if (work.date) lines.push(`Дата записи: ${formatDateRu(work.date)}.`);
  if (work.url) lines.push(`Ссылка: ${work.url}`);
  return {
    legacyId: legacyRecordId(source, 'note-work', work.id),
    title: work.title,
    md: lines.join('\n\n'),
    source: 'manual',
    tags: [ASSISTANT_ARCHIVE_TAG, 'работа'],
    citations: work.url ? [{ url: work.url, title: work.title }] : [],
    createdAt: created,
    updatedAt: created,
    kind: 'work'
  };
}

function programProject(source: string, program: AssistantProgram): AssistantProjectDraft {
  const lines = ['Программа из «Ассистента».'];
  if (program.url) lines.push(`Ссылка: ${program.url}`);
  return {
    legacyId: legacyRecordId(source, 'program', program.id),
    title: program.title,
    notes: lines.join('\n\n'),
    status: program.done ? 'done' : 'active',
    createdAt: program.createdAt,
    updatedAt: program.updatedAt || program.createdAt,
    cards: [],
    kind: 'program'
  };
}

/** Одна заметка с таблицами: состояние по дням и справочник лекарств. */
function healthNote(
  source: string,
  days: AssistantHealthDay[],
  meds: AssistantMed[]
): AssistantNoteDraft | null {
  if (days.length === 0 && meds.length === 0) return null;
  const parts = ['Дневник здоровья из «Ассистента».'];
  if (days.length > 0) {
    const header = `| Дата | Состояние | ${HEALTH_SLOTS.map((slot) => slot.label).join(' | ')} |`;
    const divider = `| --- | --- | ${HEALTH_SLOTS.map(() => '---').join(' | ')} |`;
    const rows = days.map((day) => {
      const marks = HEALTH_SLOTS.map((slot) => (day.meds[slot.id] ? '✓' : ''));
      return `| ${formatDateRu(day.date)} | ${day.state ? healthStateLabel(day.state) : '—'} | ${marks.join(' | ')} |`;
    });
    parts.push('## Состояние по дням', [header, divider, ...rows].join('\n'));
  }
  if (meds.length > 0) {
    const header = '| Название | Доза | Слот | Активно |';
    const divider = '| --- | --- | --- | --- |';
    const slotLabel = (id: string) =>
      HEALTH_SLOTS.find((slot) => slot.id === id)?.label ?? HEALTH_SLOTS[0].label;
    const rows = meds.map(
      (med) =>
        `| ${med.name} | ${med.doseMg ? `${med.doseMg} мг` : '—'} | ${slotLabel(med.slot)} | ${
          med.active ? 'да' : 'нет'
        } |`
    );
    parts.push('## Справочник лекарств', [header, divider, ...rows].join('\n'));
  }
  const stamps = [
    ...days.map((day) => dateAtNoon(day.date)),
    ...meds.map((med) => med.createdAt),
    ...meds.map((med) => med.updatedAt)
  ].filter((stamp) => stamp > 0);
  const created = stamps.length ? Math.min(...stamps) : 0;
  const updated = stamps.length ? Math.max(...stamps) : 0;
  return {
    legacyId: fixedLegacyId(source, 'note', HEALTH_ARCHIVE_TITLE),
    title: HEALTH_ARCHIVE_TITLE,
    md: parts.join('\n\n'),
    source: 'manual',
    tags: [ASSISTANT_ARCHIVE_TAG, 'здоровье', 'архив'],
    citations: [],
    createdAt: created,
    updatedAt: updated || created,
    kind: 'health'
  };
}

/** Пауза больше шести часов делит старый чат на отдельные архивные заметки. */
const CHAT_SESSION_GAP = 6 * 60 * 60 * 1000;
/** Страховка от одной гигантской заметки: длинная переписка режется на части. */
const CHAT_SESSION_MAX_MESSAGES = 100;
const CHAT_SESSION_MAX_CHARS = 80_000;

function chatSessions(messages: AssistantChatMessage[]): AssistantChatMessage[][] {
  const sessions: AssistantChatMessage[][] = [];
  let current: AssistantChatMessage[] = [];
  let lastAt = 0;
  let chars = 0;
  for (const message of messages) {
    const startsNew =
      current.length > 0 &&
      ((message.at > 0 && lastAt > 0 && message.at - lastAt > CHAT_SESSION_GAP) ||
        current.length >= CHAT_SESSION_MAX_MESSAGES ||
        chars + message.text.length > CHAT_SESSION_MAX_CHARS);
    if (startsNew) {
      sessions.push(current);
      current = [];
      lastAt = 0;
      chars = 0;
    }
    current.push(message);
    chars += message.text.length;
    if (message.at > 0) lastAt = message.at;
  }
  if (current.length > 0) sessions.push(current);
  return sessions;
}

const CHAT_STATUS_LABELS: Record<string, string> = {
  applied: 'применены',
  rejected: 'отклонены',
  pending: 'ожидают решения'
};

function chatNote(source: string, session: AssistantChatMessage[]): AssistantNoteDraft {
  const first = session[0];
  const last = session[session.length - 1];
  const title = `Чат «Ассистента» — ${chatStamp(first.at)}`;
  const blocks = ['Переписка из старого «Ассистента». Голосовые настройки не переносятся.'];
  for (const message of session) {
    const role = message.role === 'user' ? 'Пользователь' : 'Помощник';
    blocks.push(`**${role} · ${chatStamp(message.at)}**\n\n${message.text}`);
    if (message.lines.length > 0) {
      const status = CHAT_STATUS_LABELS[message.status] ?? 'без статуса';
      blocks.push(
        `> Предложенные изменения (${status}):\n> ${message.lines.map((line) => `- ${line}`).join('\n> ')}`
      );
    }
  }
  const created = first.at || 0;
  return {
    legacyId: legacyRecordId(source, 'note-chat', first.id),
    title,
    md: blocks.join('\n\n---\n\n'),
    source: 'chat',
    tags: [ASSISTANT_ARCHIVE_TAG, 'чат', 'архив'],
    citations: [],
    createdAt: created,
    updatedAt: last.at || created,
    kind: 'chat'
  };
}

/**
 * Старая копия → план записи в новые таблицы.
 *
 * Решения, которые здесь зашиты:
 * - дело без срока по умолчанию становится карточкой проекта «Без срока»
 *   (`tasksWithoutDate: 'skip'` оставляет старую стратегию — только отчёт);
 * - отметка «сделано» ставится на дату срока (истории выполнения в копии нет);
 * - `idea`/`planned` схлопываются в «Надо», `progress` → «В работе», а `done`
 *   или флаг `done` подзадачи → «Готово»;
 * - карточки-зеркала дел (`taskId`) пропускаются, если дело есть в копии;
 *   зеркало удалённого дела сохраняется как обычная карточка с пометкой;
 * - свободные карточки канбана попадают в служебный проект «Из „Ассистента“»;
 * - порядок карточек считается отдельно внутри каждой колонки;
 * - работы и чат по умолчанию становятся архивными заметками, программы —
 *   проектами, здоровье — записями раздела «Здоровье» (`health: 'module'`);
 *   `archive` остаётся совместимым режимом одной заметки.
 */
export function planAssistantImport(
  parsed: ParsedAssistantBackup,
  options: AssistantImportOptions = {}
): AssistantImportPlan {
  const today = todayIso(options.today);
  const noDateMode = options.tasksWithoutDate === 'skip' ? 'skip' : 'backlog';
  const worksMode = options.works === 'skip' ? 'skip' : 'notes';
  const programsMode = options.programs === 'skip' ? 'skip' : 'projects';
  const messagesMode = options.messages === 'skip' ? 'skip' : 'archive';
  const healthMode =
    options.health === 'archive' ? 'archive' : options.health === 'skip' ? 'skip' : 'module';
  const source = parsed.source;

  const tasks: AssistantTaskDraft[] = [];
  const backlog: AssistantTaskDraft[] = [];
  let tasksWithoutDate = 0;
  for (const task of parsed.tasks) {
    const legacyId = legacyRecordId(source, 'task', task.id);
    const doneDate = task.done ? task.dueDate || today : '';
    if (!task.dueDate) {
      if (noDateMode === 'skip') {
        tasksWithoutDate += 1;
        continue;
      }
      backlog.push({
        legacyId,
        title: task.title,
        notes: hobbyNotes(task.hobby, TASK_MAX_NOTES),
        onceDate: '',
        doneDate,
        key: assistantTaskKey('', task.title),
        createdAt: task.createdAt,
        updatedAt: task.updatedAt
      });
      continue;
    }
    tasks.push({
      legacyId,
      title: task.title,
      notes: hobbyNotes(task.hobby, TASK_MAX_NOTES),
      onceDate: task.dueDate,
      doneDate,
      key: assistantTaskKey(task.dueDate, task.title),
      createdAt: task.createdAt,
      updatedAt: task.updatedAt
    });
  }

  const taskIds = new Set(parsed.tasks.map((task) => task.id));
  const projects: AssistantProjectDraft[] = parsed.projects.map((project) => ({
    legacyId: legacyRecordId(source, 'project', project.id),
    title: project.title,
    notes: hobbyNotes(project.hobby, PROJECT_MAX_NOTES),
    status: projectStatus(project.column),
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    cards: flattenSubtasks(project.subtasks, source, project.id),
    kind: 'project'
  }));

  let mirroredCards = 0;
  let orphanMirrors = 0;
  const freeOrders: Record<CardColumn, number> = { todo: 0, doing: 0, done: 0 };
  const freeCards: AssistantCardDraft[] = [];
  for (const card of parsed.cards) {
    if (card.taskId && taskIds.has(card.taskId)) {
      mirroredCards += 1;
      continue;
    }
    const orphan = Boolean(card.taskId);
    if (orphan) orphanMirrors += 1;
    const column = cardColumn(card.column);
    const notes = noteParts(
      orphan ? 'Дело-зеркало не найдено' : '',
      hobbyNotes(card.hobby, CARD_MAX_NOTES)
    );
    freeCards.push(
      cardDraft(
        source,
        'free-cards',
        {
          id: card.id,
          title: card.title,
          notes,
          dueDate: '',
          createdAt: card.createdAt,
          updatedAt: card.updatedAt
        },
        column,
        freeOrders[column]
      )
    );
    freeOrders[column] += 1;
  }

  if (backlog.length > 0) {
    const orders: Record<CardColumn, number> = { todo: 0, doing: 0, done: 0 };
    const cards = backlog.map((task) => {
      const column: CardColumn = task.doneDate ? 'done' : 'todo';
      const card = cardDraft(
        source,
        'no-date',
        {
          id: task.legacyId,
          title: task.title,
          notes: task.notes,
          dueDate: '',
          createdAt: task.createdAt,
          updatedAt: task.updatedAt
        },
        column,
        orders[column]
      );
      orders[column] += 1;
      return card;
    });
    projects.push({
      legacyId: fixedLegacyId(source, 'project', NO_DATE_PROJECT),
      title: NO_DATE_PROJECT,
      notes: 'Дела «Ассистента» без срока: у нового расписания должна быть хотя бы колонка',
      status: 'active',
      createdAt: 0,
      updatedAt: 0,
      cards,
      kind: 'backlog'
    });
  }

  if (freeCards.length > 0) {
    projects.push({
      legacyId: fixedLegacyId(source, 'project', FREE_CARDS_PROJECT),
      title: FREE_CARDS_PROJECT,
      notes: 'Свободные карточки старого канбана',
      status: 'active',
      createdAt: 0,
      updatedAt: 0,
      cards: freeCards,
      kind: 'free-cards'
    });
  }

  const programs: AssistantProjectDraft[] =
    programsMode === 'projects' ? parsed.programs.map((program) => programProject(source, program)) : [];

  const notes: AssistantNoteDraft[] = [];
  if (worksMode === 'notes') {
    notes.push(...parsed.works.map((work) => workNote(source, work)));
  }
  if (messagesMode === 'archive') {
    for (const session of chatSessions(parsed.messages)) notes.push(chatNote(source, session));
  }
  if (healthMode === 'archive') {
    const health = healthNote(source, parsed.healthDays, parsed.meds);
    if (health) notes.push(health);
  }
  const healthDays = healthMode === 'module' ? parsed.healthDays : [];
  const healthMeds: AssistantHealthMedDraft[] =
    healthMode === 'module'
      ? parsed.meds.map((med) => ({
          ...med,
          legacyId: legacyRecordId(source, 'med', med.id)
        }))
      : [];

  const warnings: string[] = [];
  if (tasksWithoutDate > 0) {
    warnings.push(`Дела без срока пропущены: ${tasksWithoutDate}.`);
  }
  if (backlog.length > 0) {
    warnings.push(`Дела без срока перенесены в проект «${NO_DATE_PROJECT}»: ${backlog.length}.`);
  }
  if (orphanMirrors > 0) {
    warnings.push(`Карточек-зеркал без дела найдено: ${orphanMirrors}.`);
  }
  if (parsed.skippedTombstones > 0) {
    warnings.push(`Удалённых записей старого приложения пропущено: ${parsed.skippedTombstones}.`);
  }
  if (parsed.truncated > 0) {
    warnings.push(`Полей обрезано по лимитам приложения: ${parsed.truncated}.`);
  }
  if (parsed.works.length > 0) {
    warnings.push(
      worksMode === 'notes'
        ? `Работы сохранены в библиотеку: ${parsed.works.length}.`
        : `Работы не перенесены: ${parsed.works.length}.`
    );
  }
  if (parsed.programs.length > 0) {
    warnings.push(
      programsMode === 'projects'
        ? `Программы станут проектами: ${parsed.programs.length}.`
        : `Программы не перенесены: ${parsed.programs.length}.`
    );
  }
  if (parsed.messages.length > 0) {
    warnings.push(
      messagesMode === 'archive'
        ? `Чат сохранён в архив библиотеки: ${parsed.messages.length} сообщ.`
        : `Чат не перенесён: ${parsed.messages.length} сообщ.`
    );
  }
  if (parsed.healthDays.length > 0 || parsed.meds.length > 0) {
    const healthTotal = `здоровье — ${parsed.healthDays.length} дн., лекарства — ${parsed.meds.length}`;
    warnings.push(
      healthMode === 'module'
        ? `Дневник здоровья перенесён в раздел «Здоровье»: ${healthTotal}.`
        : healthMode === 'archive'
          ? `Дневник здоровья сохранён в архив: ${healthTotal}.`
          : `Не перенесено: ${healthTotal}.`
    );
  }

  return {
    events: parsed.events,
    tasks,
    backlog,
    projects,
    programs,
    notes,
    healthDays,
    healthMeds,
    skipped: {
      tasksWithoutDate,
      mirroredCards,
      orphanMirrors,
      tombstones: parsed.skippedTombstones
    },
    invalid: parsed.invalid,
    truncated: parsed.truncated,
    sourceCounts: parsed.sourceCounts,
    unsupported: parsed.unsupported,
    warnings,
    source
  };
}

