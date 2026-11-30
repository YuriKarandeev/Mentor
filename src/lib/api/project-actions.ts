/**
 * Действия помощника с проектами и канбан-доской: разбор ответа модели и
 * чистое применение к массивам проектов и карточек. Модуль без Dexie и
 * Svelte — его проверяет `npm run test:projects`.
 *
 * Правила те же, что у календаря и денег: карточка без названия или без
 * проекта не создаётся никогда, id берутся только из контекста, а неизвестный
 * id — причина пропуска, а не ошибка ответа. Порядок карточек считается тем же
 * `planMove`, что и при перетаскивании на доске.
 */
import type { Project, ProjectCard, ProjectStatus } from '../db/db';
import { uid } from '../utils/ids.ts';
import { formatDateRu, text, validDate } from '../utils/planner.ts';
import {
  CARD_MAX_NOTES,
  CARD_MAX_TITLE,
  COLUMN_LABELS,
  PROJECT_MAX_ACTIONS,
  PROJECT_MAX_NOTES,
  PROJECT_MAX_TITLE,
  PROJECT_STATUS_LABELS,
  nextOrder,
  planMove,
  type CardColumn
} from '../utils/projects.ts';

export interface CreateProjectAction {
  type: 'project.create';
  title: string;
  goal: string;
  notes: string;
  startDate: string;
  dueDate: string;
  status: ProjectStatus;
}

export interface UpdateProjectAction {
  type: 'project.update';
  id: string;
  title?: string;
  goal?: string;
  notes?: string;
  startDate?: string;
  dueDate?: string;
  status?: ProjectStatus;
}

export interface CreateCardAction {
  type: 'card.create';
  projectId: string;
  title: string;
  notes: string;
  column: CardColumn;
  dueDate: string;
}

export interface UpdateCardAction {
  type: 'card.update';
  id: string;
  title?: string;
  notes?: string;
  column?: CardColumn;
  dueDate?: string;
}

export interface MoveCardAction {
  type: 'card.move';
  id: string;
  column: CardColumn;
}

export interface DoneCardAction {
  type: 'card.done';
  id: string;
  /** true — карточка уходит в «Готово», false — возвращается в работу. */
  done: boolean;
}

export interface DeleteCardAction {
  type: 'card.delete';
  id: string;
}

export type ProjectAction =
  | CreateProjectAction
  | UpdateProjectAction
  | CreateCardAction
  | UpdateCardAction
  | MoveCardAction
  | DoneCardAction
  | DeleteCardAction;

/* ---------- разбор ответа модели ---------- */

function statusOf(value: unknown): ProjectStatus | undefined {
  return value === 'active' || value === 'paused' || value === 'done' ? value : undefined;
}

/** Колонка принимается только известная: опечатку не угадываем. */
function columnOf(value: unknown): CardColumn | undefined {
  return value === 'todo' || value === 'doing' || value === 'done' ? value : undefined;
}

/**
 * Приведение действия к безопасному виду; null — действие отбрасывается.
 * Название проекта и карточки обязательны, срок проверяется как дата,
 * а пустая строка в dueDate у project.update/card.update снимает срок.
 */
export function normalizeProjectAction(raw: unknown): ProjectAction | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  const type = text(source.type);

  if (type === 'project.create') {
    const title = text(source.title, PROJECT_MAX_TITLE);
    if (!title) return null;
    return {
      type,
      title,
      goal: text(source.goal, PROJECT_MAX_TITLE),
      notes: text(source.notes, PROJECT_MAX_NOTES),
      startDate: validDate(source.startDate),
      dueDate: validDate(source.dueDate),
      status: statusOf(source.status) ?? 'active'
    };
  }

  if (type === 'project.update') {
    const id = text(source.id, 64);
    if (!id) return null;
    const patch: Omit<UpdateProjectAction, 'type' | 'id'> = {};
    if (source.title !== undefined) {
      const title = text(source.title, PROJECT_MAX_TITLE);
      if (!title) return null;
      patch.title = title;
    }
    if (source.goal !== undefined) patch.goal = text(source.goal, PROJECT_MAX_TITLE);
    if (source.notes !== undefined) patch.notes = text(source.notes, PROJECT_MAX_NOTES);
    if (source.startDate !== undefined) {
      const startDate = validDate(source.startDate);
      // Пустая строка — «снять начало», несуществующая дата — отказ.
      if (!startDate && text(source.startDate)) return null;
      patch.startDate = startDate;
    }
    if (source.dueDate !== undefined) {
      const dueDate = validDate(source.dueDate);
      // Пустая строка — «снять срок», несуществующая дата — отказ.
      if (!dueDate && text(source.dueDate)) return null;
      patch.dueDate = dueDate;
    }
    if (source.status !== undefined) {
      const status = statusOf(source.status);
      if (!status) return null;
      patch.status = status;
    }
    if (Object.keys(patch).length === 0) return null;
    return { type, id, ...patch };
  }

  if (type === 'card.create') {
    const title = text(source.title, CARD_MAX_TITLE);
    const projectId = text(source.projectId, 64);
    if (!title || !projectId) return null;
    return {
      type,
      projectId,
      title,
      notes: text(source.notes, CARD_MAX_NOTES),
      column: columnOf(source.column) ?? 'todo',
      dueDate: validDate(source.dueDate)
    };
  }

  if (type === 'card.update') {
    const id = text(source.id, 64);
    if (!id) return null;
    const patch: Omit<UpdateCardAction, 'type' | 'id'> = {};
    if (source.title !== undefined) {
      const title = text(source.title, CARD_MAX_TITLE);
      if (!title) return null;
      patch.title = title;
    }
    if (source.notes !== undefined) patch.notes = text(source.notes, CARD_MAX_NOTES);
    if (source.column !== undefined) {
      const column = columnOf(source.column);
      if (!column) return null;
      patch.column = column;
    }
    if (source.dueDate !== undefined) {
      const dueDate = validDate(source.dueDate);
      if (!dueDate && text(source.dueDate)) return null;
      patch.dueDate = dueDate;
    }
    if (Object.keys(patch).length === 0) return null;
    return { type, id, ...patch };
  }

  if (type === 'card.move') {
    const id = text(source.id, 64);
    const column = columnOf(source.column);
    if (!id || !column) return null;
    return { type, id, column };
  }

  if (type === 'card.done') {
    const id = text(source.id, 64);
    if (!id) return null;
    return { type, id, done: source.done !== false };
  }

  if (type === 'card.delete') {
    const id = text(source.id, 64);
    return id ? { type, id } : null;
  }

  return null;
}

/* ---------- применение ---------- */

/** Состояние, к которому применяются действия помощника. */
export interface ProjectActionState {
  projects: Project[];
  cards?: ProjectCard[];
}

export interface ProjectChangeSet {
  put: Project[];
  remove: string[];
  /** id, у которых нужно снять надгробие (отмена удаления). */
  restore?: string[];
}

export interface CardChangeSet {
  put: ProjectCard[];
  remove: string[];
  restore?: string[];
}

export interface AppliedProjectAction {
  entity: 'project' | 'card';
  kind: 'create' | 'update' | 'move' | 'done' | 'delete';
  id: string;
  title: string;
  /** Колонка карточки после действия; у проекта пустая строка. */
  column: CardColumn | '';
}

export interface ProjectApplyResult {
  changes: { projects: ProjectChangeSet; cards: CardChangeSet };
  undo: { projects: ProjectChangeSet; cards: CardChangeSet };
  applied: AppliedProjectAction[];
  /** Человекочитаемые причины пропуска — показываются под ответом. */
  skipped: string[];
}

/**
 * Применяет действия к копиям списков. Возвращает изменения для базы и
 * обратный набор для кнопки «Отменить»: созданные строки удаляются,
 * изменённые и удалённые возвращаются в исходном виде.
 */
export function applyProjectActions(
  actions: unknown[],
  state: ProjectActionState,
  options: { now?: number; newId?: () => string } = {}
): ProjectApplyResult {
  const ts = options.now ?? Date.now();
  const newProjectId = options.newId ?? (() => uid('proj'));
  const newCardId = options.newId ?? (() => uid('card'));

  const projectMap = new Map(state.projects.map((project) => [project.id, { ...project }]));
  const cardMap = new Map((state.cards ?? []).map((card) => [card.id, { ...card }]));
  /** Исходные версии изменённых и удалённых строк — для отмены. */
  const projectOriginals = new Map<string, Project>();
  const cardOriginals = new Map<string, ProjectCard>();
  const createdProjects: string[] = [];
  const createdCards: string[] = [];
  const deletedCards: string[] = [];
  const applied: AppliedProjectAction[] = [];
  const skipped: string[] = [];
  let used = 0;

  const rememberProject = (project: Project): void => {
    if (!projectOriginals.has(project.id)) projectOriginals.set(project.id, { ...project });
  };

  /**
   * Перенос карточки в конец колонки тем же `planMove`, что и на доске:
   * порядок соседей перенумеровывается без дырок, меняются только нужные строки.
   */
  const moveCard = (card: ProjectCard, column: CardColumn): void => {
    const siblings = [...cardMap.values()].filter((item) => item.projectId === card.projectId);
    for (const patch of planMove(siblings, card.id, column)) {
      const current = cardMap.get(patch.id);
      if (!current) continue;
      if (!cardOriginals.has(current.id)) cardOriginals.set(current.id, { ...current });
      cardMap.set(current.id, {
        ...current,
        column: patch.column,
        order: patch.order,
        updatedAt: ts,
        dirty: 1
      });
    }
  };

  for (const raw of Array.isArray(actions) ? actions : []) {
    if (used >= PROJECT_MAX_ACTIONS) {
      skipped.push(`Слишком много действий с проектами: применены первые ${PROJECT_MAX_ACTIONS}`);
      break;
    }

    const action = normalizeProjectAction(raw);
    if (!action) {
      skipped.push('Непонятное действие с проектом или карточкой пропущено');
      continue;
    }

    if (action.type === 'project.create') {
      const row: Project = {
        id: newProjectId(),
        title: action.title,
        goal: action.goal,
        notes: action.notes,
        status: action.status,
        startDate: action.startDate,
        dueDate: action.dueDate,
        createdAt: ts,
        updatedAt: ts,
        dirty: 1
      };
      projectMap.set(row.id, row);
      createdProjects.push(row.id);
      used += 1;
      applied.push({ entity: 'project', kind: 'create', id: row.id, title: row.title, column: '' });
      continue;
    }

    if (action.type === 'project.update') {
      const existing = projectMap.get(action.id);
      if (!existing) {
        skipped.push(`Проект не найден: ${action.id}`);
        continue;
      }
      rememberProject(existing);
      const row: Project = {
        ...existing,
        title: action.title ?? existing.title,
        goal: action.goal ?? existing.goal,
        notes: action.notes ?? existing.notes,
        status: action.status ?? existing.status,
        startDate: action.startDate ?? existing.startDate,
        dueDate: action.dueDate ?? existing.dueDate,
        updatedAt: ts,
        dirty: 1
      };
      projectMap.set(row.id, row);
      used += 1;
      applied.push({ entity: 'project', kind: 'update', id: row.id, title: row.title, column: '' });
      continue;
    }

    if (action.type === 'card.create') {
      const project = projectMap.get(action.projectId);
      if (!project) {
        skipped.push(`Проект для карточки не найден: ${action.projectId}`);
        continue;
      }
      const siblings = [...cardMap.values()].filter((item) => item.projectId === project.id);
      const row: ProjectCard = {
        id: newCardId(),
        projectId: project.id,
        title: action.title,
        notes: action.notes,
        column: action.column,
        // Новая карточка встаёт в конец колонки — как в редакторе.
        order: nextOrder(siblings, action.column),
        dueDate: action.dueDate,
        createdAt: ts,
        updatedAt: ts,
        dirty: 1
      };
      cardMap.set(row.id, row);
      createdCards.push(row.id);
      used += 1;
      applied.push({ entity: 'card', kind: 'create', id: row.id, title: row.title, column: row.column });
      continue;
    }

    const existingCard = cardMap.get(action.id);
    if (!existingCard) {
      skipped.push(`Карточка не найдена: ${action.id}`);
      continue;
    }

    if (action.type === 'card.update') {
      if (!cardOriginals.has(existingCard.id)) cardOriginals.set(existingCard.id, { ...existingCard });
      const merged: ProjectCard = {
        ...existingCard,
        title: action.title ?? existingCard.title,
        notes: action.notes ?? existingCard.notes,
        dueDate: action.dueDate ?? existingCard.dueDate,
        updatedAt: ts,
        dirty: 1
      };
      cardMap.set(merged.id, merged);
      // Смена колонки ставит карточку в конец — так же, как в редакторе карточки.
      if (action.column && action.column !== merged.column) moveCard(merged, action.column);
      used += 1;
      applied.push({
        entity: 'card',
        kind: 'update',
        id: merged.id,
        title: merged.title,
        column: action.column ?? merged.column
      });
      continue;
    }

    if (action.type === 'card.move') {
      moveCard(existingCard, action.column);
      used += 1;
      applied.push({
        entity: 'card',
        kind: 'move',
        id: existingCard.id,
        title: existingCard.title,
        column: action.column
      });
      continue;
    }

    if (action.type === 'card.done') {
      if (!action.done) {
        if (existingCard.column !== 'done') {
          skipped.push(`Карточка «${existingCard.title}» не в «Готово» — снимать отметку не с чего`);
          continue;
        }
        // «Ассистент» возвращал снятую с «Готово» карточку в работу — сохраняем это.
        moveCard(existingCard, 'doing');
        used += 1;
        applied.push({
          entity: 'card',
          kind: 'done',
          id: existingCard.id,
          title: existingCard.title,
          column: 'doing'
        });
        continue;
      }
      moveCard(existingCard, 'done');
      used += 1;
      applied.push({
        entity: 'card',
        kind: 'done',
        id: existingCard.id,
        title: existingCard.title,
        column: 'done'
      });
      continue;
    }

    if (!cardOriginals.has(existingCard.id)) cardOriginals.set(existingCard.id, { ...existingCard });
    cardMap.delete(existingCard.id);
    deletedCards.push(existingCard.id);
    used += 1;
    applied.push({
      entity: 'card',
      kind: 'delete',
      id: existingCard.id,
      title: existingCard.title,
      column: existingCard.column
    });
  }

  const projectPut = [...projectMap.values()].filter(
    (project) => projectOriginals.has(project.id) || createdProjects.includes(project.id)
  );
  const cardPut = [...cardMap.values()].filter(
    (card) => cardOriginals.has(card.id) || createdCards.includes(card.id)
  );

  return {
    changes: {
      projects: { put: projectPut, remove: [] },
      cards: { put: cardPut, remove: deletedCards }
    },
    undo: {
      projects: {
        put: [...projectOriginals.values()].filter((project) => !createdProjects.includes(project.id)),
        remove: [...createdProjects],
        restore: []
      },
      cards: {
        put: [...cardOriginals.values()].filter((card) => !createdCards.includes(card.id)),
        remove: [...createdCards],
        restore: deletedCards.filter((id) => cardOriginals.has(id))
      }
    },
    applied,
    skipped
  };
}

/* ---------- подписи ---------- */

/** Подписи для карточек подтверждения: id пользователю ничего не говорит. */
export function describeProjectActions(actions: unknown[], state: ProjectActionState): string[] {
  const projects = new Map(state.projects.map((project) => [project.id, project]));
  const cards = new Map((state.cards ?? []).map((card) => [card.id, card]));

  return actions.map((raw) => {
    const action = normalizeProjectAction(raw);
    if (!action) return 'Непонятное действие с проектом — пропущено';

    if (action.type === 'project.create') {
      const start = action.startDate ? `, начало ${formatDateRu(action.startDate)}` : '';
      const due = action.dueDate ? `, срок ${formatDateRu(action.dueDate)}` : '';
      return `Создать проект «${action.title}»${start}${due}`;
    }

    if (action.type === 'project.update') {
      const name = projects.get(action.id)?.title ?? action.id;
      const parts: string[] = [];
      if (action.title) parts.push(`название «${action.title}»`);
      if (action.goal !== undefined) parts.push(`цель «${action.goal || 'пусто'}»`);
      if (action.notes !== undefined) parts.push('заметка');
      if (action.startDate !== undefined) {
        parts.push(action.startDate ? `начало ${formatDateRu(action.startDate)}` : 'без начала');
      }
      if (action.dueDate !== undefined) {
        parts.push(action.dueDate ? `срок ${formatDateRu(action.dueDate)}` : 'без срока');
      }
      if (action.status) parts.push(`статус «${PROJECT_STATUS_LABELS[action.status]}»`);
      return `Изменить проект «${name}»: ${parts.join(', ') || 'без изменений'}`;
    }

    if (action.type === 'card.create') {
      const project = projects.get(action.projectId)?.title ?? action.projectId;
      return `Добавить карточку «${action.title}» в «${COLUMN_LABELS[action.column]}» проекта «${project}»`;
    }

    const name = cards.get(action.id)?.title ?? action.id;

    if (action.type === 'card.update') {
      const parts: string[] = [];
      if (action.title) parts.push(`название «${action.title}»`);
      if (action.column) parts.push(`колонка «${COLUMN_LABELS[action.column]}»`);
      if (action.dueDate !== undefined) {
        parts.push(action.dueDate ? `срок ${formatDateRu(action.dueDate)}` : 'без срока');
      }
      if (action.notes !== undefined) parts.push('заметка');
      return `Изменить карточку «${name}»: ${parts.join(', ') || 'без изменений'}`;
    }

    if (action.type === 'card.move') {
      return `Перенести карточку «${name}» в «${COLUMN_LABELS[action.column]}»`;
    }

    if (action.type === 'card.done') {
      return action.done
        ? `Отметить карточку «${name}» выполненной`
        : `Вернуть карточку «${name}» в работу`;
    }

    return `Удалить карточку «${name}»`;
  });
}

