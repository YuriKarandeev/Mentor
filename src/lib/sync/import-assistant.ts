/**
 * Импорт копии «Ассистента» (`Project1/PlanerOld`) в Dexie.
 *
 * Разбор файла и приведение старого формата к новому живут в чистом
 * `utils/assistant-backup.ts` (их проверяет `npm run test:planner`), здесь —
 * только запись. Импорт идёт одной транзакцией: либо переносится всё, либо
 * ничего. У записей детерминированные id (`legacy-*`), поэтому повторный
 * импорт того же файла не создаёт дублей. Для данных, перенесённых старой
 * версией импортёра без `legacy-*`, остаётся сверка по смыслу (дата, срок,
 * название проекта, карточка).
 */
import {
  db,
  type HealthDay,
  type HealthMed,
  type Note,
  type PlannerEvent,
  type PlannerTask,
  type Project,
  type ProjectCard
} from '../db/db';
import { notifyLocalChange } from './signal';
import { now } from '../utils/ids';
import { normalizeDoneDates, normalizeDays } from '../utils/tasks';
import { normalizeColumn, normalizeOrder } from '../utils/projects';
import { normalizeHealthMarks, normalizeHealthSlot, normalizeHealthState } from '../utils/health';
import {
  NO_DATE_PROJECT,
  assistantTaskKey,
  dateAtNoon,
  legacyRecordId,
  parseAssistantBackup,
  planAssistantImport,
  type AssistantCard,
  type AssistantEvent,
  type AssistantHealthMedDraft,
  type AssistantImportOptions,
  type AssistantImportPlan,
  type AssistantNoteDraft,
  type AssistantProject,
  type AssistantSourceCounts,
  type AssistantTask,
  type ParsedAssistantBackup
} from '../utils/assistant-backup.ts';

export type {
  AssistantCard,
  AssistantEvent,
  AssistantHealthMedDraft,
  AssistantImportOptions,
  AssistantImportPlan,
  AssistantNoteDraft,
  AssistantProject,
  AssistantSourceCounts,
  AssistantTask,
  ParsedAssistantBackup
};
export {
  assistantState,
  parseAssistantBackup,
  planAssistantImport
} from '../utils/assistant-backup.ts';

export interface ImportResult {
  /** Сколько новых записей появилось в базе. */
  events: number;
  tasks: number;
  projects: number;
  cards: number;
  /** Архивные заметки: работы, чат и здоровье (если включены). */
  notes: number;
  /** Дни здоровья, добавленные в раздел «Здоровье». */
  healthDays: number;
  /** Лекарства, добавленные в справочник. */
  healthMeds: number;
  /** Программы обучения, перенесённые отдельными проектами. */
  programs: number;
  /** Сколько дел без срока стали карточками проекта «Без срока». */
  backlog: number;
  /** Уже были в базе, в том числе после прежнего импортёра без `legacy-*`. */
  duplicates: number;
  /** Осознанно не перенесено: дела без срока (режим skip) и карточки-зеркала. */
  skipped: number;
  /** Мусор в файле: записи без названия или с неправильной датой. */
  invalid: number;
  /** Записи, которые не воскрешаем из-за надгробий старого приложения. */
  tombstones: number;
  /** Сколько полей обрезано по лимитам нового приложения. */
  truncated: number;
  /** Зеркала дел, которых нет в копии: сохранены как обычные карточки. */
  orphanMirrors: number;
  sourceCounts: AssistantSourceCounts;
  warnings: string[];
}

function eventKey(date: string, time: string, title: string): string {
  return `${date}|${time}|${title.trim().toLowerCase()}`;
}

function projectKey(title: string): string {
  return title.trim().toLowerCase();
}

function cardKey(projectId: string, title: string, column: string): string {
  return `${projectId}|${title.trim().toLowerCase()}|${column}`;
}

/** Строки, которые действительно нужно записать, и счётчики проверки. */
interface ImportWork {
  events: PlannerEvent[];
  tasks: PlannerTask[];
  projects: Project[];
  cards: ProjectCard[];
  /** Архивные заметки: работы, чат и здоровье. */
  notes: Note[];
  /** Дни здоровья: id — сама дата. */
  healthDays: HealthDay[];
  /** Справочник лекарств с детерминированными id. */
  healthMeds: HealthMed[];
  /** Проекты из старых программ обучения. */
  programs: Project[];
  /** Сколько карточек реально добавлено в проект «Без срока». */
  backlog: number;
  duplicates: number;
  tombstones: number;
}

function createdAtOf(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * Сверяет план с базой и строит строки для одной транзакции.
 * Ничего не пишет — поэтому этот же расчёт использует предпросмотр.
 */
async function prepareAssistantImport(plan: AssistantImportPlan): Promise<ImportWork> {
  const ts = now();
  const [
    knownEvents,
    knownTasks,
    knownProjects,
    knownCards,
    knownNotes,
    knownHealthDays,
    knownHealthMeds,
    tombstoneRows
  ] = await Promise.all([
    db.events.toArray(),
    db.tasks.toArray(),
    db.projects.toArray(),
    db.projectCards.toArray(),
    db.notes.toArray(),
    db.healthDays.toArray(),
    db.healthMeds.toArray(),
    db.tombstones.toArray()
  ]);

  const work: ImportWork = {
    events: [],
    tasks: [],
    projects: [],
    cards: [],
    notes: [],
    healthDays: [],
    healthMeds: [],
    programs: [],
    backlog: 0,
    duplicates: 0,
    tombstones: 0
  };
  const tombstoned = new Set(tombstoneRows.map((row) => row.id));
  const eventById = new Set(knownEvents.map((row) => row.id));
  const eventKeys = new Set(
    knownEvents.map((row) => eventKey(row.date, row.time, row.title))
  );
  const taskById = new Set(knownTasks.map((row) => row.id));
  const taskKeys = new Set(
    knownTasks.map((row) => assistantTaskKey(row.onceDate, row.title))
  );
  const projectById = new Map(knownProjects.map((row) => [row.id, row]));
  const projectByKey = new Map<string, Project>();
  for (const row of knownProjects) {
    const key = projectKey(row.title);
    if (!projectByKey.has(key)) projectByKey.set(key, row);
  }
  const cardById = new Set(knownCards.map((row) => row.id));
  const cardKeys = new Set(
    knownCards.map((row) => cardKey(row.projectId, row.title, row.column))
  );
  const noteById = new Set(knownNotes.map((row) => row.id));
  const healthDayById = new Set(knownHealthDays.map((row) => row.id));
  const healthMedById = new Set(knownHealthMeds.map((row) => row.id));

  /* события: детерминированный id, затем сверка со старым импортом */
  for (const event of plan.events) {
    const id = legacyRecordId(plan.source, 'event', event.id);
    const key = eventKey(event.date, event.time, event.title);
    if (eventById.has(id) || eventKeys.has(key)) {
      work.duplicates += 1;
      continue;
    }
    if (tombstoned.has(`event:${id}`)) {
      work.tombstones += 1;
      continue;
    }
    work.events.push({
      id,
      title: event.title,
      date: event.date,
      time: event.allDay ? '' : event.time,
      endTime: event.endTime,
      allDay: event.allDay,
      notes: event.notes,
      createdAt: createdAtOf(event.createdAt, ts),
      updatedAt: ts,
      dirty: 1
    });
  }

  /* дела: срок и отметка «сделано» сохраняются как есть */
  for (const task of plan.tasks) {
    if (taskById.has(task.legacyId) || taskKeys.has(task.key)) {
      work.duplicates += 1;
      continue;
    }
    if (tombstoned.has(`task:${task.legacyId}`)) {
      work.tombstones += 1;
      continue;
    }
    work.tasks.push({
      id: task.legacyId,
      title: task.title,
      notes: task.notes,
      days: normalizeDays([]),
      onceDate: task.onceDate,
      time: '',
      done: task.doneDate ? normalizeDoneDates([task.doneDate]) : [],
      createdAt: createdAtOf(task.createdAt, ts),
      updatedAt: ts,
      dirty: 1
    });
  }

  /* проекты: новый id детерминированный, существующий — по старой копии */
  for (const project of plan.projects) {
    const key = projectKey(project.title);
    const existing = projectById.get(project.legacyId) ?? projectByKey.get(key);
    let projectId = project.legacyId;
    if (existing) {
      work.duplicates += 1;
      projectId = existing.id;
    } else if (tombstoned.has(`project:${project.legacyId}`)) {
      work.tombstones += 1;
      // Удалённый проект не воскрешаем вместе с его карточками.
      continue;
    } else {
      const row: Project = {
        id: projectId,
        title: project.title,
        goal: '',
        notes: project.notes,
        status: project.status,
        // У старого приложения плановой даты начала нет — полосу рисует срок.
        startDate: '',
        dueDate: '',
        createdAt: createdAtOf(project.createdAt, ts),
        updatedAt: ts,
        dirty: 1
      };
      work.projects.push(row);
      projectById.set(row.id, row);
      projectByKey.set(key, row);
    }

    for (const card of project.cards) {
      const cardDuplicate =
        cardById.has(card.legacyId) ||
        cardKeys.has(cardKey(projectId, card.title, card.column));
      if (cardDuplicate) {
        work.duplicates += 1;
        continue;
      }
      if (tombstoned.has(`projectCard:${card.legacyId}`)) {
        work.tombstones += 1;
        continue;
      }
      work.cards.push({
        id: card.legacyId,
        projectId,
        title: card.title,
        notes: card.notes,
        column: normalizeColumn(card.column),
        order: normalizeOrder(card.order),
        dueDate: card.dueDate,
        createdAt: createdAtOf(card.createdAt, ts),
        updatedAt: ts,
        dirty: 1
      });
      if (project.title === NO_DATE_PROJECT) work.backlog += 1;
    }
  }

  /* программы: тот же принцип, что у проектов, но без карточек в старой копии */
  for (const program of plan.programs) {
    const key = projectKey(program.title);
    const existing = projectById.get(program.legacyId) ?? projectByKey.get(key);
    if (existing) {
      work.duplicates += 1;
      continue;
    }
    if (tombstoned.has(`project:${program.legacyId}`)) {
      work.tombstones += 1;
      continue;
    }
    const row: Project = {
      id: program.legacyId,
      title: program.title,
      goal: '',
      notes: program.notes,
      status: program.status,
      startDate: '',
      dueDate: '',
      createdAt: createdAtOf(program.createdAt, ts),
      updatedAt: createdAtOf(program.updatedAt, program.createdAt || ts),
      dirty: 1
    };
    work.programs.push(row);
    projectById.set(row.id, row);
    projectByKey.set(key, row);
    for (const card of program.cards) {
      const cardDuplicate = cardById.has(card.legacyId);
      if (cardDuplicate) {
        work.duplicates += 1;
        continue;
      }
      if (tombstoned.has(`projectCard:${card.legacyId}`)) {
        work.tombstones += 1;
        continue;
      }
      work.cards.push({
        id: card.legacyId,
        projectId: row.id,
        title: card.title,
        notes: card.notes,
        column: normalizeColumn(card.column),
        order: normalizeOrder(card.order),
        dueDate: card.dueDate,
        createdAt: createdAtOf(card.createdAt, ts),
        updatedAt: ts,
        dirty: 1
      });
    }
  }

  /* архивные заметки: работы, чат и здоровье — только по выбранным опциям */
  for (const note of plan.notes) {
    if (noteById.has(note.legacyId)) {
      work.duplicates += 1;
      continue;
    }
    if (tombstoned.has(`note:${note.legacyId}`)) {
      work.tombstones += 1;
      continue;
    }
    const created = createdAtOf(note.createdAt, ts);
    work.notes.push({
      id: note.legacyId,
      title: note.title,
      md: note.md,
      source: note.source,
      tags: note.tags,
      citations: note.citations.length > 0 ? note.citations : undefined,
      createdAt: created,
      updatedAt: Math.max(created, createdAtOf(note.updatedAt, created)),
      dirty: 1
    });
    noteById.add(note.legacyId);
  }

  /* здоровье: день уникален по дате, лекарство — по legacy-id */
  for (const day of plan.healthDays) {
    if (healthDayById.has(day.date)) {
      work.duplicates += 1;
      continue;
    }
    if (tombstoned.has(`healthDay:${day.date}`)) {
      work.tombstones += 1;
      continue;
    }
    const created = dateAtNoon(day.date) || createdAtOf(day.updatedAt, ts);
    const updated = Math.max(created, createdAtOf(day.updatedAt, created));
    work.healthDays.push({
      id: day.date,
      date: day.date,
      state: normalizeHealthState(day.state),
      marks: normalizeHealthMarks(day.meds),
      createdAt: created,
      updatedAt: updated,
      dirty: 1
    });
    healthDayById.add(day.date);
  }

  for (const med of plan.healthMeds) {
    if (healthMedById.has(med.legacyId)) {
      work.duplicates += 1;
      continue;
    }
    if (tombstoned.has(`healthMed:${med.legacyId}`)) {
      work.tombstones += 1;
      continue;
    }
    const created = createdAtOf(med.createdAt, ts);
    work.healthMeds.push({
      id: med.legacyId,
      name: med.name,
      doseMg: med.doseMg,
      slot: normalizeHealthSlot(med.slot),
      active: med.active,
      createdAt: created,
      updatedAt: Math.max(created, createdAtOf(med.updatedAt, created)),
      dirty: 1
    });
    healthMedById.add(med.legacyId);
  }

  return work;
}

function resultOf(plan: AssistantImportPlan, work: ImportWork): ImportResult {
  return {
    events: work.events.length,
    tasks: work.tasks.length,
    projects: work.projects.length,
    cards: work.cards.length,
    notes: work.notes.length,
    healthDays: work.healthDays.length,
    healthMeds: work.healthMeds.length,
    programs: work.programs.length,
    backlog: work.backlog,
    duplicates: work.duplicates,
    skipped: plan.skipped.tasksWithoutDate + plan.skipped.mirroredCards,
    invalid: plan.invalid,
    tombstones: work.tombstones,
    truncated: plan.truncated,
    orphanMirrors: plan.skipped.orphanMirrors,
    sourceCounts: plan.sourceCounts,
    warnings: plan.warnings
  };
}

/** Предпросмотр: что будет создано и что уже есть, без записи в базу. */
export async function previewAssistantImportPlan(
  plan: AssistantImportPlan
): Promise<ImportResult> {
  return resultOf(plan, await prepareAssistantImport(plan));
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('Не удалось прочитать JSON: файл повреждён или это не копия «Ассистента»');
  }
}

/**
 * Записывает план в базу одной транзакцией. Если хотя бы одна таблица
 * недоступна, не сохраняется ничего — повторный запуск безопасен.
 */
export async function importAssistantPlan(plan: AssistantImportPlan): Promise<ImportResult> {
  const work = await prepareAssistantImport(plan);
  if (
    work.events.length > 0 ||
    work.tasks.length > 0 ||
    work.projects.length > 0 ||
    work.cards.length > 0 ||
    work.programs.length > 0 ||
    work.notes.length > 0 ||
    work.healthDays.length > 0 ||
    work.healthMeds.length > 0
  ) {
    await db.transaction(
      'rw',
      [db.events, db.tasks, db.projects, db.projectCards, db.notes, db.healthDays, db.healthMeds],
      async () => {
        if (work.events.length > 0) await db.events.bulkPut(work.events);
        if (work.tasks.length > 0) await db.tasks.bulkPut(work.tasks);
        if (work.projects.length > 0) await db.projects.bulkPut(work.projects);
        if (work.programs.length > 0) await db.projects.bulkPut(work.programs);
        if (work.cards.length > 0) await db.projectCards.bulkPut(work.cards);
        if (work.notes.length > 0) await db.notes.bulkPut(work.notes);
        if (work.healthDays.length > 0) await db.healthDays.bulkPut(work.healthDays);
        if (work.healthMeds.length > 0) await db.healthMeds.bulkPut(work.healthMeds);
      }
    );
    notifyLocalChange();
  }
  return resultOf(plan, work);
}

/** Предпросмотр файла: ничего не пишет, показывает отчёт и будущие счётчики. */
export async function previewAssistantFileText(
  raw: string,
  options: AssistantImportOptions = {}
): Promise<ImportResult> {
  const plan = planAssistantImport(parseAssistantBackup(parseJson(raw)), options);
  return previewAssistantImportPlan(plan);
}

/** Разбирает файл копии и переносит из него всё, что поддерживается. */
export async function importAssistantFileText(
  raw: string,
  options: AssistantImportOptions = {}
): Promise<ImportResult> {
  const plan = planAssistantImport(parseAssistantBackup(parseJson(raw)), options);
  return importAssistantPlan(plan);
}
