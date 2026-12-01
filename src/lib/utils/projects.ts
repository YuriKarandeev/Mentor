/**
 * Проекты и их канбан-доска.
 *
 * Чистые функции без Dexie и DOM: порядок карточек, перенос между колонками,
 * прогресс и подписи. Всё, что пишется в базу, приходит сюда за «планом
 * перемещения» — так одну и ту же логику использует и страница, и тесты.
 */
import { localDate, validDate } from './planner.ts';

/** Колонки канбана. Порядок массива — порядок колонок на экране. */
export type CardColumn = 'todo' | 'doing' | 'done';

export const CARD_COLUMNS: CardColumn[] = ['todo', 'doing', 'done'];

export const COLUMN_LABELS: Record<CardColumn, string> = {
  todo: 'Надо',
  doing: 'В работе',
  done: 'Готово'
};

export const COLUMN_HINTS: Record<CardColumn, string> = {
  todo: 'Что предстоит сделать',
  doing: 'Взято в работу прямо сейчас',
  done: 'Завершённые карточки'
};

export const PROJECT_MAX_TITLE = 120;
export const PROJECT_MAX_NOTES = 1000;
export const CARD_MAX_TITLE = 160;
export const CARD_MAX_NOTES = 600;
/** Сколько действий с проектами и карточками модель делает за один ответ. */
export const PROJECT_MAX_ACTIONS = 4;

/** Подписи статуса проекта. */
export const PROJECT_STATUS_LABELS = {
  active: 'активный',
  paused: 'на паузе',
  done: 'завершён'
} as const;

/** Подвкладки раздела «Проекты». Порядок массива — порядок кнопок. */
export type ProjectTab = 'active' | 'done';

export const PROJECT_TABS: ProjectTab[] = ['active', 'done'];

export const PROJECT_TAB_LABELS: Record<ProjectTab, string> = {
  active: 'В работе',
  done: 'Завершённые'
};

/** Проект завершён — он живёт на подвкладке «Завершённые», а не в общем списке. */
export function isFinished(project: { status: string }): boolean {
  return project.status === 'done';
}

/** Подвкладка проекта: завершённые отдельно, активные и пауза — вместе. */
export function projectTab(project: { status: string }): ProjectTab {
  return isFinished(project) ? 'done' : 'active';
}

/**
 * Проекты выбранной подвкладки в исходном (уже отсортированном) порядке.
 * Новый массив: исходный список и порядок в нём не меняются.
 */
export function projectsOnTab<T extends { status: string }>(projects: T[], tab: ProjectTab): T[] {
  return projects.filter((project) => projectTab(project) === tab);
}

/** Адрес раздела: у «В работе» он общий, у «Завершённых» — свой. */
export function projectsPath(tab: ProjectTab): string {
  return tab === 'done' ? '/projects/done' : '/projects';
}

/**
 * Разбор хвоста адреса «Проектов»: пусто — «В работе», `done`/`active` —
 * подвкладка, иначе id проекта. Id всегда начинается с `proj_` (`uid('proj')`),
 * поэтому литерал подвкладки не может совпасть с id и старые ссылки вида
 * `#/projects/proj_…` работают как раньше. Битая процентная запись не роняет
 * роутер — вместо неё пустой id.
 */
export function parseProjectsPath(parts: string[]): { id: string; tab: ProjectTab } {
  const [head = ''] = parts;
  if (head === 'done' || head === 'active') return { id: '', tab: head };
  return { id: decodeId(head), tab: 'active' };
}

function decodeId(value: string): string {
  try {
    return value ? decodeURIComponent(value) : '';
  } catch {
    return '';
  }
}

export function normalizeColumn(value: unknown): CardColumn {
  return value === 'doing' || value === 'done' ? value : 'todo';
}

/** Порядок карточки — целое неотрицательное число; мусор из облака становится 0. */
export function normalizeOrder(value: unknown): number {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export interface CardLike {
  id: string;
  column: string;
  order: number;
}

export interface CardOrderPatch {
  id: string;
  column: CardColumn;
  order: number;
}

/** Сортировка карточек внутри колонки: сначала порядок, затем id — стабильно на всех устройствах. */
export function compareCards(a: CardLike, b: CardLike): number {
  const diff = normalizeOrder(a.order) - normalizeOrder(b.order);
  if (diff !== 0) return diff;
  return a.id.localeCompare(b.id);
}

/** Карточки одной колонки, отсортированные по порядку. */
export function cardsIn<T extends CardLike>(cards: T[], column: CardColumn): T[] {
  return cards.filter((card) => normalizeColumn(card.column) === column).sort(compareCards);
}

/** Карточки проекта, сгруппированные по колонкам. */
export function boardOf<T extends CardLike & { projectId: string }>(
  cards: T[],
  projectId: string
): Record<CardColumn, T[]> {
  const own = cards.filter((card) => card.projectId === projectId);
  return {
    todo: cardsIn(own, 'todo'),
    doing: cardsIn(own, 'doing'),
    done: cardsIn(own, 'done')
  };
}

/** Следующий свободный номер в колонке — карточка встаёт в конец. */
export function nextOrder(cards: CardLike[], column: CardColumn): number {
  const list = cardsIn(cards, column);
  return list.reduce((max, card) => Math.max(max, normalizeOrder(card.order) + 1), 0);
}

/** Прогресс доски: сколько карточек в «Готово». */
export function boardProgress(cards: CardLike[]): { done: number; total: number; pct: number } {
  const total = cards.length;
  const done = cards.filter((card) => normalizeColumn(card.column) === 'done').length;
  return { done, total, pct: total === 0 ? 0 : Math.round((done / total) * 100) };
}

/**
 * План переноса карточки в колонку: она встаёт последней, а порядок всех
 * карточек колонки перенумеровывается без дырок. Возвращаются только те
 * строки, которые действительно меняются, — лишних записей в базу не будет.
 */
export function planMove(cards: CardLike[], cardId: string, column: CardColumn): CardOrderPatch[] {
  const moved = cards.find((card) => card.id === cardId);
  if (!moved) return [];
  // Оставшиеся карточки перенумеровываются без дырок: иначе на месте
  // перемещённой образовался бы дубль порядка.
  const target = cardsIn(cards, column)
    .filter((card) => card.id !== cardId)
    .map((card, index) => ({ ...card, column, order: index }));
  return patchesFor([...target, { ...moved, column, order: target.length }], cards);
}

/**
 * Сдвиг карточки внутри своей колонки: delta −1 — выше, +1 — ниже.
 * На краю списка ничего не происходит.
 */
export function planShift(cards: CardLike[], cardId: string, delta: number): CardOrderPatch[] {
  const moved = cards.find((card) => card.id === cardId);
  if (!moved) return [];
  const column = normalizeColumn(moved.column);
  const list = cardsIn(cards, column);
  const index = list.findIndex((card) => card.id === cardId);
  const next = index + delta;
  if (index < 0 || next < 0 || next >= list.length) return [];
  const reordered = [...list];
  const [item] = reordered.splice(index, 1);
  reordered.splice(next, 0, item);
  return patchesFor(
    reordered.map((card, i) => ({ ...card, order: i })),
    cards
  );
}

/** Патчи только для тех карточек, у которых изменились колонка или порядок. */
function patchesFor(next: CardLike[], current: CardLike[]): CardOrderPatch[] {
  const before = new Map(current.map((card) => [card.id, card] as [string, CardLike]));
  const patches: CardOrderPatch[] = [];
  for (const card of next) {
    const column = normalizeColumn(card.column);
    const order = normalizeOrder(card.order);
    const old = before.get(card.id);
    if (!old || normalizeColumn(old.column) !== column || normalizeOrder(old.order) !== order) {
      patches.push({ id: card.id, column, order });
    }
  }
  return patches;
}

/** Активные проекты идут первыми, затем пауза, затем завершённые. */
export function compareProjects(
  a: { title: string; status: string; dueDate: string; createdAt: number },
  b: { title: string; status: string; dueDate: string; createdAt: number }
): number {
  const rank = (status: string) => (status === 'active' ? 0 : status === 'paused' ? 1 : 2);
  const byStatus = rank(a.status) - rank(b.status);
  if (byStatus !== 0) return byStatus;
  // Ближайший срок — выше; проекты без срока идут после.
  if (a.dueDate !== b.dueDate) {
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate.localeCompare(b.dueDate);
  }
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  return a.title.localeCompare(b.title, 'ru');
}

/** Подпись дедлайна: «до 28.11.2026» или пустая строка. */
export function dueLabel(dueDate: string): string {
  return dueDate ? `до ${dueDate.slice(8, 10)}.${dueDate.slice(5, 7)}.${dueDate.slice(0, 4)}` : '';
}

/** Полоса проекта на диаграмме Ганта. */
export interface ProjectSpan {
  /** «ГГГГ-ММ-ДД» начала полосы; пустая строка — дат нет совсем. */
  start: string;
  /** «ГГГГ-ММ-ДД» конца полосы, никогда не раньше начала. */
  end: string;
  /** Ни начала, ни срока: проект показывается в разделе «Без даты». */
  undated: boolean;
}

/**
 * Даты полосы проекта. Срок берётся у проекта, а если его нет — у самой
 * поздней карточки со сроком: доска уже знает, когда всё должно быть готово.
 * Начало без явной даты отсчитывается от создания проекта — так старые
 * проекты попадают на диаграмму без ручной правки.
 */
export function projectSpan(
  project: { startDate?: string; dueDate?: string; createdAt: number },
  cards: Array<{ dueDate?: string }> = []
): ProjectSpan {
  const startDate = validDate(project.startDate);
  const dueDate = validDate(project.dueDate);
  const cardDue = cards.reduce((max, card) => {
    const value = validDate(card.dueDate);
    return value > max ? value : max;
  }, '');
  const end = dueDate || cardDue;
  const created =
    Number.isFinite(project.createdAt) && project.createdAt > 0
      ? localDate(project.createdAt)
      : '';
  // Без срока нет и полосы: одинокие даты создания проектов в «Без даты»
  // не должны растягивать ленту на годы назад.
  const from = startDate || (end ? created || end : '');
  if (!from) return { start: '', end: '', undated: true };
  const to = end && end >= from ? end : from;
  return { start: from, end: to, undated: false };
}

/**
 * Подпись интервала проекта для списков: «01.03 – 30.04.2026»,
 * «01.03.2026 – 30.04.2027», «с 01.03.2026» или «до 30.04.2026».
 */
export function spanLabel(start: string, end: string): string {
  const from = validDate(start);
  const to = validDate(end);
  if (!from && !to) return '';
  if (!from) return dueLabel(to);
  if (!to) return `с ${ruDate(from)}`;
  if (from === to) return `с ${ruDate(from)}`;
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return sameYear ? `${ruShort(from)} – ${ruDate(to)}` : `${ruDate(from)} – ${ruDate(to)}`;
}

function ruDate(iso: string): string {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
}

function ruShort(iso: string): string {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
}
