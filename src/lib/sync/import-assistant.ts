/**
 * Импорт копии «Ассистента» (`Project1/PlanerOld`) в Dexie.
 *
 * Разбор файла и приведение старого формата к новому живут в чистом
 * `utils/assistant-backup.ts` (их проверяет `npm run test:planner`), здесь —
 * только запись: события, дела, проекты и карточки канбана. Повторный импорт
 * безопасен: события сверяются по дате+времени+названию, дела — по сроку,
 * проекты — по названию, карточки — по проекту, названию и колонке.
 */
import {
  addEvent,
  addProject,
  addProjectCard,
  addTask,
  allEvents,
  allProjectCards,
  allProjects,
  allTasks,
  toggleTaskDone
} from '../db/db';
import {
  assistantTaskKey,
  parseAssistantBackup,
  planAssistantImport,
  type AssistantCard,
  type AssistantEvent,
  type AssistantImportPlan,
  type AssistantProject,
  type AssistantTask,
  type ParsedAssistantBackup
} from '../utils/assistant-backup.ts';

export type {
  AssistantCard,
  AssistantEvent,
  AssistantImportPlan,
  AssistantProject,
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
  /** Уже были в базе или повторяются внутри файла. */
  duplicates: number;
  /** Осознанно не перенесено: дела без срока и карточки-зеркала. */
  skipped: number;
  /** Мусор в файле: записи без названия или с неправильной датой. */
  invalid: number;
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

/** Записывает план в базу и считает, что реально добавилось. */
export async function importAssistantPlan(plan: AssistantImportPlan): Promise<ImportResult> {
  const result: ImportResult = {
    events: 0,
    tasks: 0,
    projects: 0,
    cards: 0,
    duplicates: 0,
    skipped: plan.skipped.tasksWithoutDate + plan.skipped.mirroredCards,
    invalid: plan.invalid
  };

  /* события */
  const knownEvents = new Set(
    (await allEvents()).map((row) => eventKey(row.date, row.time, row.title))
  );
  for (const event of plan.events) {
    const key = eventKey(event.date, event.time, event.title);
    if (knownEvents.has(key)) {
      result.duplicates += 1;
      continue;
    }
    await addEvent({
      title: event.title,
      date: event.date,
      time: event.time,
      endTime: event.endTime,
      allDay: event.allDay,
      notes: event.notes
    });
    knownEvents.add(key);
    result.events += 1;
  }

  /* дела */
  const knownTasks = new Set((await allTasks()).map((row) => assistantTaskKey(row.onceDate, row.title)));
  for (const task of plan.tasks) {
    if (knownTasks.has(task.key)) {
      result.duplicates += 1;
      continue;
    }
    const created = await addTask({
      title: task.title,
      notes: task.notes,
      onceDate: task.onceDate
    });
    if (task.doneDate) await toggleTaskDone(created.id, task.doneDate, true);
    knownTasks.add(task.key);
    result.tasks += 1;
  }

  /* проекты и их карточки */
  const projectsByTitle = new Map((await allProjects()).map((row) => [projectKey(row.title), row.id]));
  const knownCards = new Set(
    (await allProjectCards()).map((row) => cardKey(row.projectId, row.title, row.column))
  );
  for (const project of plan.projects) {
    const key = projectKey(project.title);
    let projectId = projectsByTitle.get(key);
    if (projectId) {
      result.duplicates += 1;
    } else {
      const created = await addProject({
        title: project.title,
        notes: project.notes,
        status: project.status
      });
      projectId = created.id;
      projectsByTitle.set(key, projectId);
      result.projects += 1;
    }

    for (const card of project.cards) {
      const key = cardKey(projectId, card.title, card.column);
      if (knownCards.has(key)) {
        result.duplicates += 1;
        continue;
      }
      await addProjectCard({
        projectId,
        title: card.title,
        notes: card.notes,
        column: card.column,
        dueDate: card.dueDate
      });
      knownCards.add(key);
      result.cards += 1;
    }
  }

  return result;
}

/** Разбирает файл копии и переносит из него всё, что поддерживается. */
export async function importAssistantFileText(raw: string): Promise<ImportResult> {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error('Не удалось прочитать JSON: файл повреждён или это не копия «Ассистента»');
  }
  return importAssistantPlan(planAssistantImport(parseAssistantBackup(json)));
}
