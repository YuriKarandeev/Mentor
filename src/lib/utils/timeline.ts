/**
 * Диаграмма Ганта: полосы проектов, карточки, дела и события на одной шкале.
 *
 * Модуль чистый — ни Dexie, ни Svelte, ни DOM: только даты, массивы и
 * арифметика, поэтому его проверяет `npm run test:timeline`. Календарные дни
 * считаются по UTC: переход на летнее время не должен сдвигать полосу на
 * сутки, а в данных остаются строки «ГГГГ-ММ-ДД».
 */
import { pad2, validDate } from './planner.ts';
import { normalizeColumn, projectSpan } from './projects.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Что за полоса: проект, карточка канбана, дело, событие или идея без даты. */
export type TimelineKind = 'project' | 'card' | 'task' | 'event' | 'idea';

export interface TimelineProject {
  id: string;
  title: string;
  status?: string;
  startDate?: string;
  dueDate?: string;
  createdAt: number;
}

export interface TimelineCard {
  id: string;
  projectId: string;
  title: string;
  column: string;
  dueDate?: string;
}

export interface TimelineTask {
  id: string;
  title: string;
  /** Дни недели повтора: 0 — понедельник … 6 — воскресенье. */
  days?: number[];
  /** «ГГГГ-ММ-ДД» разового дела. */
  onceDate?: string;
  /** Отметки выполнения по датам. */
  done?: string[];
}

export interface TimelineEvent {
  id: string;
  title: string;
  date: string;
}

/** Полоса на диаграмме. */
export interface TimelineItem {
  /** Уникальный ключ полосы: у повторов дела один id на каждую дату. */
  key: string;
  kind: TimelineKind;
  title: string;
  /** «ГГГГ-ММ-ДД» начала; у дела и события совпадает с концом. */
  start: string;
  /** «ГГГГ-ММ-ДД» конца, не раньше начала. */
  end: string;
  projectId?: string;
  column?: string;
  done?: boolean;
  /** Дорожка внутри строки: пересекающиеся карточки не наезжают друг на друга. */
  lane: number;
  /** Полоса выходит за горизонт диаграммы — на экране она обрезается. */
  clipped: boolean;
}

export interface TimelineRow {
  key: string;
  title: string;
  kind: TimelineKind;
  /** Номер строки сверху вниз: строки не переставляются при перерисовке. */
  lane: number;
  projectId?: string;
  items: TimelineItem[];
}

/** Что осталось без дат: проект без начала и срока или карточка-идея. */
export interface UnscheduledItem {
  kind: 'project' | 'idea';
  id: string;
  title: string;
  projectId?: string;
  projectTitle?: string;
  column?: string;
}

/** Пересечение двух проектов по времени. */
export interface TimelineOverlap {
  id: string;
  aId: string;
  bId: string;
  a: string;
  b: string;
  /** Сколько календарных дней проекты идут одновременно. */
  days: number;
}

/** Шаг последовательности: проект, его полоса и свободное окно после него. */
export interface SequenceEntry {
  id: string;
  title: string;
  start: string;
  end: string;
  /** Длительность полосы в днях, включая обе границы. */
  days: number;
  /** Свободных дней до начала следующего проекта; null — проект последний. */
  gapAfter: number | null;
  /** Срок уже прошёл, а проект не завершён. */
  late: boolean;
}

export interface TimelineCounts {
  projects: number;
  cards: number;
  tasks: number;
  events: number;
  ideas: number;
}

export interface MonthSpan {
  /** «ГГГГ-ММ» — ключ месяца. */
  key: string;
  /** «март 2026» для шапки. */
  label: string;
  /** Сколько дней месяца попадает в горизонт. */
  days: number;
}

export interface TimelineInput {
  projects?: TimelineProject[];
  cards?: TimelineCard[];
  tasks?: TimelineTask[];
  events?: TimelineEvent[];
  /** Начало горизонта, «ГГГГ-ММ-ДД». */
  from: string;
  /** Конец горизонта включительно. */
  to: string;
  /** Сегодняшняя дата для отметки «сегодня» и просрочки; пусто — не считаем. */
  today?: string;
  /**
   * Не показывать завершённые проекты (`status: 'done'`) и их карточки.
   * «Лента» включает флаг по умолчанию: завершённая работа не занимает
   * ресурсы, а её полосы только удлиняют диаграмму.
   */
  withoutFinished?: boolean;
}

export interface TimelineModel {
  from: string;
  to: string;
  /** Дней в горизонте, включая обе границы. */
  days: number;
  /** Индекс сегодняшнего дня от начала горизонта; -1 — сегодня вне горизонта. */
  todayIndex: number;
  rows: TimelineRow[];
  unscheduled: UnscheduledItem[];
  overlaps: TimelineOverlap[];
  sequence: SequenceEntry[];
  months: MonthSpan[];
  counts: TimelineCounts;
}

/** Календарный день в UTC — только для арифметики, в данных живут строки. */
function utc(iso: string): number {
  return Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
}

/** Сколько календарных дней между датами: `daysBetween('2026-03-01','2026-03-02')` = 1. */
export function daysBetween(from: string, to: string): number {
  return Math.round((utc(to) - utc(from)) / DAY_MS);
}

/** Сдвиг даты на дни без часовых поясов и переходов времени. */
export function shiftIso(iso: string, days: number): string {
  const date = new Date(utc(iso) + days * DAY_MS);
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/** День недели: 0 — понедельник … 6 — воскресенье. */
export function weekdayOf(iso: string): number {
  return (new Date(utc(iso)).getUTCDay() + 6) % 7;
}

/** Последний день месяца «ГГГГ-ММ». */
export function lastDayOfMonth(month: string): string {
  const date = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0));
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

const MONTH_NAMES_RU = [
  'январь',
  'февраль',
  'март',
  'апрель',
  'май',
  'июнь',
  'июль',
  'август',
  'сентябрь',
  'октябрь',
  'ноябрь',
  'декабрь'
];

/** «2026-03» → «март 2026». */
export function monthLabel(month: string): string {
  const index = Number(month.slice(5, 7)) - 1;
  const name = MONTH_NAMES_RU[index] ?? month;
  return `${name} ${month.slice(0, 4)}`;
}

/**
 * Месяцы горизонта с числом дней внутри него: шапка диаграммы строится по ним,
 * а не по всем месяцам года.
 */
export function monthSpans(from: string, to: string): MonthSpan[] {
  const start = validDate(from);
  const end = validDate(to);
  if (!start || !end || start > end) return [];
  const spans: MonthSpan[] = [];
  let cursor = `${start.slice(0, 7)}-01`;
  while (cursor <= end) {
    const month = cursor.slice(0, 7);
    const last = lastDayOfMonth(month);
    const firstInWindow = cursor < start ? start : cursor;
    const lastInWindow = last > end ? end : last;
    spans.push({
      key: month,
      label: monthLabel(month),
      days: daysBetween(firstInWindow, lastInWindow) + 1
    });
    cursor = shiftIso(last, 1);
  }
  return spans;
}

/**
 * Дорожки для полос одной строки: полосы, которые пересекаются по времени,
 * получают разные номера. Номера возвращаются в порядке исходного массива.
 */
export function assignLanes(ranges: Array<{ start: string; end: string }>): number[] {
  const order = ranges
    .map((range, index) => ({ index, start: range.start, end: range.end }))
    .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  const laneEnds: string[] = [];
  const lanes = new Array<number>(ranges.length).fill(0);
  for (const range of order) {
    let lane = laneEnds.findIndex((end) => end < range.start);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(range.end);
    } else {
      laneEnds[lane] = range.end;
    }
    lanes[range.index] = lane;
  }
  return lanes;
}

/** Пересечения по времени: пара проектов и число общих дней. */
export function findOverlaps(
  items: Array<{ id: string; title: string; start: string; end: string }>
): TimelineOverlap[] {
  const overlaps: TimelineOverlap[] = [];
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      const a = items[i];
      const b = items[j];
      const start = a.start > b.start ? a.start : b.start;
      const end = a.end < b.end ? a.end : b.end;
      if (start > end) continue;
      overlaps.push({
        id: `${a.id}|${b.id}`,
        aId: a.id,
        bId: b.id,
        a: a.title,
        b: b.title,
        days: daysBetween(start, end) + 1
      });
    }
  }
  return overlaps;
}

/** Одно вхождение дела: повтор разворачивается в конкретные даты горизонта. */
export interface TaskOccurrence {
  /** «дело-id@2026-03-02» — уникален для каждой даты. */
  key: string;
  id: string;
  title: string;
  date: string;
  done: boolean;
}

/**
 * Дело на горизонте: разовое — одной датой, повтор — по дням недели.
 * Дело без расписания не выполняется никогда, поэтому дат не даёт.
 */
export function expandTask(task: TimelineTask, from: string, to: string): TaskOccurrence[] {
  const start = validDate(from);
  const end = validDate(to);
  if (!start || !end || start > end) return [];
  const done = new Set((task.done ?? []).filter((date) => typeof date === 'string'));
  const make = (date: string): TaskOccurrence => ({
    key: `${task.id}@${date}`,
    id: task.id,
    title: task.title,
    date,
    done: done.has(date)
  });

  const once = validDate(task.onceDate);
  if (once) return once >= start && once <= end ? [make(once)] : [];

  const days = (task.days ?? []).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6);
  if (days.length === 0) return [];

  const wanted = new Set(days);
  const occurrences: TaskOccurrence[] = [];
  const total = daysBetween(start, end);
  for (let offset = 0; offset <= total; offset += 1) {
    const date = shiftIso(start, offset);
    if (wanted.has(weekdayOf(date))) occurrences.push(make(date));
  }
  return occurrences;
}

const EMPTY_COUNTS: TimelineCounts = { projects: 0, cards: 0, tasks: 0, events: 0, ideas: 0 };

/** Сдвиг месяца «ГГГГ-ММ» на delta месяцев: `monthShift('2026-12', 1)` = «2027-01». */
export function monthShift(month: string, delta: number): string {
  const date = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}`;
}

/**
 * Горизонт диаграммы: с начала месяца, в котором «сегодня», на `months`
 * месяцев вперёд включительно.
 */
export function horizonRange(months: number, today: string): { from: string; to: string } {
  const current = validDate(today);
  const month = current ? current.slice(0, 7) : '1970-01';
  const count = Number.isInteger(months) && months > 0 ? months : 3;
  const last = monthShift(month, count - 1);
  return { from: `${month}-01`, to: lastDayOfMonth(last) };
}

/**
 * Собирает модель диаграммы: строки проектов с карточками, строку дел,
 * строку событий, список «Без даты», наложения и последовательность.
 * Проекты без дат не теряются — они уходят в `unscheduled`.
 */
export function buildTimeline(input: TimelineInput): TimelineModel {
  const from = validDate(input.from);
  const to = validDate(input.to);
  const today = validDate(input.today);
  if (!from || !to || from > to) {
    return {
      from: from || '',
      to: to || '',
      days: 0,
      todayIndex: -1,
      rows: [],
      unscheduled: [],
      overlaps: [],
      sequence: [],
      months: [],
      counts: { ...EMPTY_COUNTS }
    };
  }

  const days = daysBetween(from, to) + 1;
  const todayIndex = today ? daysBetween(from, today) : -1;
  const cards = input.cards ?? [];
  // Завершённые проекты уходят вместе со своими карточками: иначе они остались
  // бы в «Без даты» и в счётчиках, хотя на диаграмме их нет.
  const projects = (input.projects ?? []).filter(
    (project) => project && !(input.withoutFinished && project.status === 'done')
  );
  const counts: TimelineCounts = { ...EMPTY_COUNTS };
  const unscheduled: UnscheduledItem[] = [];

  /** Полоса выходит за горизонт — на экране её обрезают по краям шкалы. */
  const marked = (start: string, end: string): boolean => start < from || end > to;

  const dated: Array<{
    project: TimelineProject;
    start: string;
    end: string;
    cards: Array<{ card: TimelineCard; date: string }>;
  }> = [];

  for (const project of projects) {
    if (!project || !String(project.title ?? '').trim()) continue;
    const own = cards.filter((card) => card && card.projectId === project.id);
    const span = projectSpan(project, own);
    if (span.undated) {
      unscheduled.push({
        kind: 'project',
        id: project.id,
        title: project.title,
        projectId: project.id
      });
      continue;
    }
    // Карточки с датой рисуются внутри полосы; карточки «Надо» без даты —
    // идеи, они попадают в «Без даты», а не в произвольный день.
    const withDate = own
      .map((card) => ({ card, date: validDate(card.dueDate) }))
      .filter((item) => Boolean(item.date));
    dated.push({ project, start: span.start, end: span.end, cards: withDate });

    for (const card of own) {
      if (normalizeColumn(card.column) === 'todo' && !validDate(card.dueDate)) {
        unscheduled.push({
          kind: 'idea',
          id: card.id,
          title: card.title,
          projectId: project.id,
          projectTitle: project.title,
          column: 'todo'
        });
        counts.ideas += 1;
      }
    }
  }

  dated.sort(
    (a, b) =>
      a.start.localeCompare(b.start) ||
      a.end.localeCompare(b.end) ||
      a.project.title.localeCompare(b.project.title, 'ru')
  );

  const rows: TimelineRow[] = [];
  for (const entry of dated) {
    const projectItem: TimelineItem = {
      key: `project:${entry.project.id}`,
      kind: 'project',
      title: entry.project.title,
      start: entry.start,
      end: entry.end,
      projectId: entry.project.id,
      lane: 0,
      clipped: marked(entry.start, entry.end)
    };
    counts.projects += 1;

    // Две карточки с одинаковым сроком не должны перекрывать друг друга.
    const lanes = assignLanes(entry.cards.map((item) => ({ start: item.date, end: item.date })));
    const cardItems: TimelineItem[] = entry.cards.map((item, index) => ({
      key: `card:${item.card.id}`,
      kind: 'card',
      title: item.card.title,
      start: item.date,
      end: item.date,
      projectId: entry.project.id,
      column: normalizeColumn(item.card.column),
      done: normalizeColumn(item.card.column) === 'done',
      lane: lanes[index] ?? 0,
      clipped: marked(item.date, item.date)
    }));
    counts.cards += cardItems.length;

    rows.push({
      key: `project:${entry.project.id}`,
      title: entry.project.title,
      kind: 'project',
      lane: rows.length,
      projectId: entry.project.id,
      items: [projectItem, ...cardItems]
    });
  }

  // Дела: повтор разворачивается в даты, поэтому в строке может быть много точек.
  const taskItems: TimelineItem[] = [];
  for (const task of input.tasks ?? []) {
    if (!task || !String(task.title ?? '').trim()) continue;
    for (const occurrence of expandTask(task, from, to)) {
      taskItems.push({
        key: `task:${occurrence.key}`,
        kind: 'task',
        title: occurrence.title,
        start: occurrence.date,
        end: occurrence.date,
        done: occurrence.done,
        lane: 0,
        clipped: false
      });
    }
  }
  if (taskItems.length > 0) {
    counts.tasks = taskItems.length;
    rows.push({ key: 'tasks', title: 'Дела', kind: 'task', lane: rows.length, items: taskItems });
  }

  const eventItems: TimelineItem[] = [];
  for (const event of input.events ?? []) {
    if (!event || !String(event.title ?? '').trim()) continue;
    const date = validDate(event.date);
    if (!date || date < from || date > to) continue;
    eventItems.push({
      key: `event:${event.id}`,
      kind: 'event',
      title: event.title,
      start: date,
      end: date,
      lane: 0,
      clipped: false
    });
  }
  if (eventItems.length > 0) {
    counts.events = eventItems.length;
    rows.push({ key: 'events', title: 'События', kind: 'event', lane: rows.length, items: eventItems });
  }

  const overlaps = findOverlaps(
    dated.map((entry) => ({
      id: entry.project.id,
      title: entry.project.title,
      start: entry.start,
      end: entry.end
    }))
  );

  // Последовательность: проекты в порядке начала и свободные окна между ними.
  const sequence: SequenceEntry[] = dated.map((entry, index) => {
    const next = dated[index + 1];
    const due = validDate(entry.project.dueDate);
    return {
      id: entry.project.id,
      title: entry.project.title,
      start: entry.start,
      end: entry.end,
      days: daysBetween(entry.start, entry.end) + 1,
      gapAfter: next ? Math.max(0, daysBetween(entry.end, next.start) - 1) : null,
      late: Boolean(due && today && due < today && entry.project.status !== 'done')
    };
  });

  return {
    from,
    to,
    days,
    todayIndex: todayIndex >= 0 && todayIndex < days ? todayIndex : -1,
    rows,
    unscheduled,
    overlaps,
    sequence,
    months: monthSpans(from, to),
    counts
  };
}