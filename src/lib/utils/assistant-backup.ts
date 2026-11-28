/**
 * Разбор JSON-копии «Ассистента» — чистые функции без Dexie.
 *
 * Экспорт «Ассистента» — это `{ app: 'planer', schema: 3, state: {...} }`.
 * В состоянии лежат календарь (`events`), дела (`tasks`), проекты с подзадачами
 * (`projects`) и свободные карточки канбана (`kanbanCards`). Разбор посекционный:
 * отсутствие секции — не ошибка, поэтому копия без календаря тоже принимается.
 * Приведение старого формата к новому — в `planAssistantImport`, запись в базу —
 * в `sync/import-assistant.ts`. «Голое» состояние (как в localStorage старого
 * браузера) принимается наравне с файлом копии.
 */
import {
  PROJECT_COLUMNS,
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

/** Глубже не разбираем: вложенность — редкость, а защита от мусора нужна. */
export const SUBTASK_MAX_DEPTH = 4;
/** Увлечение — короткая метка («dj», «code»), а не текст. */
const HOBBY_MAX = 40;
/** Проект для карточек, у которых в «Ассистенте» не было доски. */
export const FREE_CARDS_PROJECT = 'Из «Ассистента»';

export interface AssistantEvent {
  id: string;
  title: string;
  date: string;
  time: string;
  endTime: string;
  allDay: boolean;
  notes: string;
  createdAt: number;
}

/** Дело старого приложения: один срок (`deadline`) и флаг выполнения. */
export interface AssistantTask {
  id: string;
  title: string;
  /** «ГГГГ-ММ-ДД» или пустая строка, если срока не было. */
  dueDate: string;
  done: boolean;
  hobby: string;
}

/** Подзадача проекта: в старом канбане это карточка со своей колонкой. */
export interface AssistantSubtask {
  id: string;
  title: string;
  dueDate: string;
  column: ProjectColumn;
  subtasks: AssistantSubtask[];
}

export interface AssistantProject {
  id: string;
  title: string;
  column: ProjectColumn;
  hobby: string;
  subtasks: AssistantSubtask[];
}

/** Карточка старого канбана; `taskId` заполнен, если карточка — зеркало дела. */
export interface AssistantCard {
  id: string;
  title: string;
  column: ProjectColumn;
  taskId: string;
  hobby: string;
}

export interface ParsedAssistantBackup {
  events: AssistantEvent[];
  tasks: AssistantTask[];
  projects: AssistantProject[];
  cards: AssistantCard[];
  /** Сколько элементов не похожи на запись (суммарно по всем секциям). */
  invalid: number;
  /** `app` из файла — для сообщения пользователю. */
  source: string;
}

/** Счётчик мусора: разбор секций идёт рекурсивно, поэтому объект, а не число. */
interface Counter {
  invalid: number;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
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

function parseEvents(items: unknown[], counter: Counter): AssistantEvent[] {
  const events: AssistantEvent[] = [];
  for (const item of items) {
    const source = asRecord(item);
    if (!source) {
      counter.invalid += 1;
      continue;
    }
    const title = text(source.title);
    const date = validDate(source.date);
    if (!title || !date) {
      counter.invalid += 1;
      continue;
    }
    const time = validTime(source.time);
    const allDay = source.allDay === true || !time;
    const endTime = allDay ? '' : validTime(source.endTime);
    const createdAt = Number(source.createdAt);
    events.push({
      id: text(source.id),
      title,
      date,
      time: allDay ? '' : time,
      endTime: endTime && endTime > time ? endTime : '',
      allDay,
      notes: text(source.notes),
      createdAt: Number.isFinite(createdAt) && createdAt > 0 ? createdAt : 0
    });
  }
  return events;
}

function parseTasks(items: unknown[], counter: Counter): AssistantTask[] {
  const tasks: AssistantTask[] = [];
  for (const item of items) {
    const source = asRecord(item);
    if (!source) {
      counter.invalid += 1;
      continue;
    }
    const title = text(source.title, TASK_MAX_TITLE);
    if (!title) {
      counter.invalid += 1;
      continue;
    }
    tasks.push({
      id: text(source.id),
      title,
      dueDate: validDate(source.deadline),
      done: source.done === true,
      hobby: text(source.hobby, HOBBY_MAX)
    });
  }
  return tasks;
}

function parseSubtasks(items: unknown[], depth: number, counter: Counter): AssistantSubtask[] {
  const out: AssistantSubtask[] = [];
  for (const item of items) {
    const source = asRecord(item);
    if (!source) {
      counter.invalid += 1;
      continue;
    }
    const title = text(source.title, CARD_MAX_TITLE);
    if (!title) {
      counter.invalid += 1;
      continue;
    }
    let nested: AssistantSubtask[] = [];
    if (Array.isArray(source.subtasks) && source.subtasks.length > 0) {
      if (depth >= SUBTASK_MAX_DEPTH) counter.invalid += 1;
      else nested = parseSubtasks(source.subtasks, depth + 1, counter);
    }
    out.push({
      id: text(source.id),
      title,
      dueDate: validDate(source.deadline),
      column: projectColumn(source.column),
      subtasks: nested
    });
  }
  return out;
}

function parseProjects(items: unknown[], counter: Counter): AssistantProject[] {
  const projects: AssistantProject[] = [];
  for (const item of items) {
    const source = asRecord(item);
    if (!source) {
      counter.invalid += 1;
      continue;
    }
    const title = text(source.title, PROJECT_MAX_TITLE);
    if (!title) {
      counter.invalid += 1;
      continue;
    }
    projects.push({
      id: text(source.id),
      title,
      column: projectColumn(source.column),
      hobby: text(source.hobby, HOBBY_MAX),
      subtasks: Array.isArray(source.subtasks) ? parseSubtasks(source.subtasks, 1, counter) : []
    });
  }
  return projects;
}

function parseCards(items: unknown[], counter: Counter): AssistantCard[] {
  const cards: AssistantCard[] = [];
  for (const item of items) {
    const source = asRecord(item);
    if (!source) {
      counter.invalid += 1;
      continue;
    }
    const title = text(source.title, CARD_MAX_TITLE);
    if (!title) {
      counter.invalid += 1;
      continue;
    }
    cards.push({
      id: text(source.id),
      title,
      column: projectColumn(source.column),
      taskId: text(source.taskId),
      hobby: text(source.hobby, HOBBY_MAX)
    });
  }
  return cards;
}

/**
 * Разбор уже распарсенного JSON. Бросает понятную ошибку, только если в файле
 * нет ни одной известной секции: копия без календаря — это всё ещё копия.
 */
export function parseAssistantBackup(raw: unknown): ParsedAssistantBackup {
  const state = assistantState(raw);
  const known = ['events', 'tasks', 'projects', 'kanbanCards'];
  if (!known.some((key) => key in state)) {
    throw new Error('В файле нет событий, дел или проектов «Ассистента»');
  }

  const counter: Counter = { invalid: 0 };
  const root = asRecord(raw);
  const source = root && typeof root.app === 'string' ? root.app : 'assistant';
  return {
    events: parseEvents(listOf(state, 'events', counter), counter),
    tasks: parseTasks(listOf(state, 'tasks', counter), counter),
    projects: parseProjects(listOf(state, 'projects', counter), counter),
    cards: parseCards(listOf(state, 'kanbanCards', counter), counter),
    invalid: counter.invalid,
    source
  };
}

/* --------------------------------------------------------------- план импорта */

/** Дело, готовое к `addTask`: расписание уже приведено к новому формату. */
export interface AssistantTaskDraft {
  title: string;
  notes: string;
  onceDate: string;
  /** Дата отметки «сделано» («ГГГГ-ММ-ДД») или пустая строка. */
  doneDate: string;
  /** Ключ дедупликации: срок + название. */
  key: string;
}

/** Карточка, готовая к `addProjectCard`. */
export interface AssistantCardDraft {
  title: string;
  notes: string;
  column: CardColumn;
  dueDate: string;
  /** Ключ дедупликации внутри проекта: название + колонка. */
  key: string;
}

export interface AssistantProjectDraft {
  title: string;
  notes: string;
  status: 'active' | 'paused' | 'done';
  cards: AssistantCardDraft[];
}

export interface AssistantImportPlan {
  events: AssistantEvent[];
  tasks: AssistantTaskDraft[];
  projects: AssistantProjectDraft[];
  /** Что не переносится и почему — для сообщения в настройках. */
  skipped: {
    /** В «Ассистенте» дело могло быть без срока, а новому расписание обязательно. */
    tasksWithoutDate: number;
    /** Карточки-зеркала дел: дело уже перенесено, дубль не нужен. */
    mirroredCards: number;
  };
  invalid: number;
  source: string;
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

function cardDraft(
  column: ProjectColumn,
  card: { title: string; notes: string; dueDate: string }
): AssistantCardDraft {
  const target = cardColumn(column);
  return {
    title: card.title,
    notes: card.notes ? text(card.notes, CARD_MAX_NOTES) : '',
    column: target,
    dueDate: validDate(card.dueDate),
    key: `${card.title.trim().toLowerCase()}|${target}`
  };
}

/** Подзадачи всех уровней становятся карточками; вложенность остаётся в заметке. */
function flattenSubtasks(
  items: AssistantSubtask[],
  parent = '',
  out: AssistantCardDraft[] = []
): AssistantCardDraft[] {
  for (const item of items) {
    out.push(
      cardDraft(item.column, {
        title: item.title,
        notes: parent ? `Внутри «${parent}»` : '',
        dueDate: item.dueDate
      })
    );
    flattenSubtasks(item.subtasks, item.title, out);
  }
  return out;
}

/**
 * Старая копия → план записи в новые таблицы.
 *
 * Решения, которые здесь зашиты:
 * - дело без срока не переносится: `addTask` требует дату или дни недели;
 * - отметка «сделано» ставится на дату срока (истории выполнения в старой копии нет);
 * - `idea`/`planned` схлопываются в «Надо», `progress` → «В работе»;
 * - карточки-зеркала дел (`taskId`) пропускаются, иначе получится дубль;
 * - свободные карточки канбана попадают в служебный проект «Из „Ассистента“».
 */
export function planAssistantImport(
  parsed: ParsedAssistantBackup,
  options: { today?: string } = {}
): AssistantImportPlan {
  const today = todayIso(options.today);

  const tasks: AssistantTaskDraft[] = [];
  let tasksWithoutDate = 0;
  for (const task of parsed.tasks) {
    if (!task.dueDate) {
      tasksWithoutDate += 1;
      continue;
    }
    tasks.push({
      title: task.title,
      notes: hobbyNotes(task.hobby, TASK_MAX_NOTES),
      onceDate: task.dueDate,
      doneDate: task.done ? task.dueDate || today : '',
      key: assistantTaskKey(task.dueDate, task.title)
    });
  }

  const projects: AssistantProjectDraft[] = parsed.projects.map((project) => ({
    title: project.title,
    notes: hobbyNotes(project.hobby, PROJECT_MAX_NOTES),
    status: projectStatus(project.column),
    cards: flattenSubtasks(project.subtasks)
  }));

  let mirroredCards = 0;
  const freeCards: AssistantCardDraft[] = [];
  for (const card of parsed.cards) {
    if (card.taskId) {
      mirroredCards += 1;
      continue;
    }
    freeCards.push(cardDraft(card.column, { title: card.title, notes: '', dueDate: '' }));
  }
  if (freeCards.length > 0) {
    projects.push({
      title: FREE_CARDS_PROJECT,
      notes: 'Свободные карточки старого канбана',
      status: 'active',
      cards: freeCards
    });
  }

  return {
    events: parsed.events,
    tasks,
    projects,
    skipped: { tasksWithoutDate, mirroredCards },
    invalid: parsed.invalid,
    source: parsed.source
  };
}

