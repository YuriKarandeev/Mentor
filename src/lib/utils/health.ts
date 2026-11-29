/**
 * Здоровье: состояние по дням и справочник лекарств.
 *
 * Модуль без Dexie, Svelte и сети — его проверяет `npm run test:health`.
 * Один день хранит одно состояние и отметки приёма по слотам. Отметка
 * ставится слоту, а не конкретному лекарству: в старом «Ассистенте» было
 * так же, иначе список лекарств нельзя было менять, не теряя историю.
 */
import { addDaysIso, text, todayIso, validDate } from './planner.ts';
import { weekdayIndex } from './tasks.ts';

/** Пять состояний дня — от подъёма до спада. */
export type HealthState = 'strongUp' | 'up' | 'ok' | 'down' | 'strongDown';

/** Порядок состояний на экране: сверху подъём, снизу спад. */
export const HEALTH_STATES: HealthState[] = ['strongUp', 'up', 'ok', 'down', 'strongDown'];

export const HEALTH_STATE_LABELS: Record<HealthState, string> = {
  strongUp: 'Подъём',
  up: 'Лёгкий +',
  ok: 'Норма',
  down: 'Лёгкий −',
  strongDown: 'Спад'
};

/** Короткая подпись для календаря и узких кнопок. */
export const HEALTH_STATE_SHORT: Record<HealthState, string> = {
  strongUp: '↑↑',
  up: '↑',
  ok: '=',
  down: '↓',
  strongDown: '↓↓'
};

/** Оценка для графика: −2…2. Пустое состояние не имеет оценки. */
export const HEALTH_STATE_SCORE: Record<HealthState, number> = {
  strongUp: 2,
  up: 1,
  ok: 0,
  down: -1,
  strongDown: -2
};

/** Тон для CSS: хорошее, нейтральное, плохое или не отмечено. */
export type HealthTone = 'good' | 'neutral' | 'bad' | 'none';

export function healthTone(state: unknown): HealthTone {
  const value = normalizeHealthState(state);
  if (!value) return 'none';
  if (value === 'strongUp' || value === 'up') return 'good';
  if (value === 'ok') return 'neutral';
  return 'bad';
}

export function healthScore(state: unknown): number {
  const value = normalizeHealthState(state);
  return value ? HEALTH_STATE_SCORE[value] : 0;
}

/** Слоты приёма: утро, день, вечер, перед сном. */
export type HealthSlot = 'morning' | 'day' | 'evening' | 'night';

export interface HealthSlotDef {
  id: HealthSlot;
  label: string;
  short: string;
  hint: string;
}

export const HEALTH_SLOTS: HealthSlotDef[] = [
  { id: 'morning', label: 'Утро', short: 'утро', hint: 'После пробуждения' },
  { id: 'day', label: 'День', short: 'день', hint: 'Днём' },
  { id: 'evening', label: 'Вечер', short: 'вечер', hint: 'Вечером' },
  { id: 'night', label: 'Перед сном', short: 'сон', hint: 'Перед сном' }
];

export type HealthMarks = Record<HealthSlot, boolean>;

export function emptyHealthMarks(): HealthMarks {
  return { morning: false, day: false, evening: false, night: false };
}

/** Отметки из локальной базы или облака: принимаем только настоящие слоты. */
export function normalizeHealthMarks(value: unknown): HealthMarks {
  const source =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const out = emptyHealthMarks();
  for (const slot of HEALTH_SLOTS) out[slot.id] = source[slot.id] === true;
  return out;
}

export function healthSlotsTaken(value: unknown): number {
  const marks = normalizeHealthMarks(value);
  return HEALTH_SLOTS.reduce((sum, slot) => sum + (marks[slot.id] ? 1 : 0), 0);
}

export function healthMarksComplete(value: unknown): boolean {
  return healthSlotsTaken(value) === HEALTH_SLOTS.length;
}

/** Следующий неотмеченный слот: подсказка «что осталось принять». */
export function nextHealthSlot(value: unknown): HealthSlot | '' {
  const marks = normalizeHealthMarks(value);
  return HEALTH_SLOTS.find((slot) => !marks[slot.id])?.id ?? '';
}

export interface HealthDayLike {
  date: string;
  state?: string;
  marks?: HealthMarks;
}

/** Заполнен ли день: состояние или хотя бы один приём. */
export function healthDayFilled(day: HealthDayLike | null | undefined): boolean {
  if (!day) return false;
  return Boolean(normalizeHealthState(day.state)) || healthSlotsTaken(day.marks) > 0;
}

/** Подпись дня для карточки: «Норма · 2 из 4 приёмов». */
export function healthDaySummary(day: HealthDayLike | null | undefined): string {
  if (!day) return 'День не отмечен';
  const state = normalizeHealthState(day.state);
  const taken = healthSlotsTaken(day.marks);
  const parts: string[] = [];
  if (state) parts.push(HEALTH_STATE_LABELS[state]);
  if (taken > 0) parts.push(`${taken} из ${HEALTH_SLOTS.length} приёмов`);
  return parts.length > 0 ? parts.join(' · ') : 'День не отмечен';
}

/** Состояние из старой копии или облака; неизвестное значение — пустая строка. */
export function normalizeHealthState(value: unknown): HealthState | '' {
  const raw = text(value);
  return (HEALTH_STATES as string[]).includes(raw) ? (raw as HealthState) : '';
}

export function healthStateLabel(value: unknown): string {
  const state = normalizeHealthState(value);
  return state ? HEALTH_STATE_LABELS[state] : 'Не отмечено';
}

/* ------------------------------------------------------------------ лекарства */

export const HEALTH_MED_NAME_MAX = 80;
export const HEALTH_MED_DOSE_MAX = 1000;

/** Слот по умолчанию — утро: так же поступал старый «Ассистент». */
export function normalizeHealthSlot(value: unknown): HealthSlot {
  const raw = text(value);
  return HEALTH_SLOTS.some((slot) => slot.id === raw) ? (raw as HealthSlot) : 'morning';
}

/** Доза в миллиграммах: 0 — не указана, иначе от 0,1 до 1000 мг. */
export function normalizeHealthDose(value: unknown): number {
  const n = Math.round((Number(value) || 0) * 10) / 10;
  return Number.isFinite(n) && n > 0 ? Math.min(n, HEALTH_MED_DOSE_MAX) : 0;
}

export interface HealthMedLike {
  id: string;
  name: string;
  doseMg: number;
  slot: string;
  active: boolean;
}

export function healthMedDoseLabel(med: Pick<HealthMedLike, 'doseMg'>): string {
  const dose = normalizeHealthDose(med.doseMg);
  if (!dose) return 'доза не указана';
  return `${dose % 1 === 0 ? dose : dose.toFixed(1)} мг`;
}

/** Активные лекарства первыми, затем по слоту и названию. */
export function compareHealthMeds(a: HealthMedLike, b: HealthMedLike): number {
  if (a.active !== b.active) return a.active ? -1 : 1;
  const slotA = HEALTH_SLOTS.findIndex((slot) => slot.id === normalizeHealthSlot(a.slot));
  const slotB = HEALTH_SLOTS.findIndex((slot) => slot.id === normalizeHealthSlot(b.slot));
  if (slotA !== slotB) return slotA - slotB;
  return text(a.name).localeCompare(text(b.name), 'ru');
}

/** Лекарства, которые нужно принять в указанный слот. */
export function healthMedsForSlot<T extends HealthMedLike>(
  meds: T[],
  slot: HealthSlot,
  options: { activeOnly?: boolean } = {}
): T[] {
  const activeOnly = options.activeOnly !== false;
  return meds
    .filter((med) => normalizeHealthSlot(med.slot) === slot && (!activeOnly || med.active))
    .sort((a, b) => text(a.name).localeCompare(text(b.name), 'ru'));
}

/* ------------------------------------------------------------------ календарь */

const MONTH_TITLES = [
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

/** «2026-11» из даты или месяца; мусор — пустая строка. */
export function healthMonthOf(value: unknown): string {
  const raw = text(value);
  const month = /^\d{4}-\d{2}$/.test(raw) ? raw : raw.slice(0, 7);
  return validDate(`${month}-01`) ? month : '';
}

/** «ноябрь 2026» — заголовок календаря. */
export function healthMonthTitle(value: unknown): string {
  const month = healthMonthOf(value);
  if (!month) return '';
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(5, 7)) - 1;
  return `${MONTH_TITLES[index]} ${year}`;
}

/** Сдвиг месяца на delta; результат всегда «ГГГГ-ММ». */
export function shiftHealthMonth(value: unknown, delta: number): string {
  const month = healthMonthOf(value);
  if (!month) return '';
  const d = new Date(
    Number(month.slice(0, 4)),
    Number(month.slice(5, 7)) - 1 + (Number(delta) || 0),
    1
  );
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export interface HealthCalendarDay {
  date: string;
  /** День относится к выбранному месяцу, а не к соседнему. */
  inMonth: boolean;
}

/**
 * Сетка месяца с понедельника: ровно 6 недель, чтобы высота не прыгала
 * при перелистывании. Дни соседних месяцев нужны для навигации.
 */
export function healthMonthGrid(value: unknown): HealthCalendarDay[] {
  const month = healthMonthOf(value);
  if (!month) return [];
  const first = `${month}-01`;
  const start = addDaysIso(first, -weekdayIndex(first));
  return Array.from({ length: 42 }, (_, index) => {
    const date = addDaysIso(start, index);
    return { date, inMonth: date.slice(0, 7) === month };
  });
}

/**
 * Сколько дней подряд заполнено до сегодня включительно. Дни без отметок
 * разрывают серию; пустая история даёт 0.
 */
export function healthStreak(
  days: Array<{ date: string; state?: string; marks?: HealthMarks }>,
  today?: string
): number {
  const filled = new Set(
    days
      .filter((day) => healthDayFilled(day))
      .map((day) => validDate(day.date))
      .filter(Boolean)
  );
  let cursor = validDate(today) || todayIso();
  let count = 0;
  while (cursor && filled.has(cursor)) {
    count += 1;
    cursor = addDaysIso(cursor, -1);
  }
  return count;
}
