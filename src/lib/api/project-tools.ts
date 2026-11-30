import {
  CARD_MAX_NOTES,
  CARD_MAX_TITLE,
  PROJECT_MAX_ACTIONS,
  PROJECT_MAX_NOTES,
  PROJECT_MAX_TITLE
} from '../utils/projects.ts';

/**
 * Третий инструмент помощника — проекты и канбан-доска. Отдельная схема по той
 * же причине, что и `budget_actions`: у проектов свои лимиты и своё правило
 * «id берём из контекста, придуманный id — пропуск».
 *
 * Аргументы приходят строкой JSON и разбираются `parsePlannerArgs`: форма
 * ответа та же — `reply` плюс массив свободно описанных действий, мусор
 * отбрасывает `normalizeProjectAction`.
 */
export const PROJECT_ACTIONS_TOOL = {
  type: 'function',
  function: {
    name: 'project_actions',
    description:
      'Завести проект, изменить его название, цель, срок или статус, добавить карточку на канбан-доску, перенести её по колонкам, отметить готовой или удалить. Вызывай на каждый ответ помощника; если пользователь не просит менять проекты, оставляй actions пустым.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['reply'],
      properties: {
        reply: {
          type: 'string',
          description: 'Ответ пользователю по-русски: 1–3 коротких предложения.'
        },
        actions: {
          type: 'array',
          description: `Не больше ${PROJECT_MAX_ACTIONS} действий с проектами за ответ.`,
          maxItems: PROJECT_MAX_ACTIONS,
          items: {
            type: 'object',
            required: ['type'],
            properties: {
              type: {
                type: 'string',
                enum: [
                  'project.create',
                  'project.update',
                  'card.create',
                  'card.update',
                  'card.move',
                  'card.done',
                  'card.delete'
                ],
                description:
                  'Что сделать: проект (project.*) или карточку канбана (card.*).'
              },
              id: {
                type: 'string',
                description:
                  'id существующего проекта для project.update или карточки для card.update/card.move/card.done/card.delete.'
              },
              projectId: {
                type: 'string',
                description:
                  'id проекта из списка в контексте — только для card.create. Не выдумывай id: карточка в неизвестный проект не запишется.'
              },
              title: {
                type: 'string',
                description: `Название проекта (до ${PROJECT_MAX_TITLE} символов) или карточки (до ${CARD_MAX_TITLE}).`
              },
              goal: {
                type: 'string',
                description: `Цель проекта, до ${PROJECT_MAX_TITLE} символов.`
              },
              notes: {
                type: 'string',
                description: `Заметка к проекту (до ${PROJECT_MAX_NOTES} символов) или карточке (до ${CARD_MAX_NOTES}).`
              },
              column: {
                type: 'string',
                enum: ['todo', 'doing', 'done'],
                description:
                  'Колонка канбана: todo — «Надо», doing — «В работе», done — «Готово». Без колонки карточка встаёт в «Надо».'
              },
              startDate: {
                type: 'string',
                description:
                  'Начало проекта в формате ГГГГ-ММ-ДД. Пустая строка в project.update снимает начало; позже срока не ставь.'
              },
              dueDate: {
                type: 'string',
                description:
                  'Срок в формате ГГГГ-ММ-ДД. Пустая строка в project.update/card.update снимает срок.'
              },
              status: {
                type: 'string',
                enum: ['active', 'paused', 'done'],
                description: 'Статус проекта: активный, на паузе или завершён.'
              },
              done: {
                type: 'boolean',
                description:
                  'Для card.done: true — карточка уходит в «Готово», false — возвращается в «В работе».'
              }
            }
          }
        }
      }
    }
  }
} as const;
