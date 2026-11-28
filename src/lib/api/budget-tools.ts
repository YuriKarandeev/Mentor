import { BUDGET_MAX_ACTIONS, BUDGET_MAX_NOTES, BUDGET_MAX_PAYEE } from '../utils/budget.ts';

/**
 * Второй инструмент помощника — деньги. Отдельная схема, а не расширение
 * `planner_actions`: у календаря и бюджета разные лимиты и разные правила
 * безопасности, а модели проще выбирать, когда инструмент назван по делу.
 *
 * Аргументы приходят строкой JSON и разбираются `parsePlannerArgs`: форма
 * ответа та же — `reply` плюс массив свободно описанных действий, мусор
 * отбрасывает `normalizeBudgetAction`.
 */
export const BUDGET_ACTIONS_TOOL = {
  type: 'function',
  function: {
    name: 'budget_actions',
    description:
      'Записать, поправить или удалить операцию по бюджету, оплатить регулярный платёж, а также завести или изменить счёт, категорию, платёж и актив. Вызывай на каждый ответ помощника; если пользователь не просит менять деньги, оставляй actions пустым.',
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
          description: `Не больше ${BUDGET_MAX_ACTIONS} действий за ответ.`,
          maxItems: BUDGET_MAX_ACTIONS,
          items: {
            type: 'object',
            required: ['type'],
            properties: {
              type: {
                type: 'string',
                enum: [
                  'transaction.expense',
                  'transaction.income',
                  'transaction.transfer',
                  'transaction.update',
                  'transaction.delete',
                  'obligation.pay',
                  'obligation.create',
                  'obligation.update',
                  'account.create',
                  'account.update',
                  'category.create',
                  'category.update',
                  'asset.create',
                  'asset.update'
                ],
                description:
                  'Что сделать: операция (transaction.*), регулярный платёж (obligation.*), счёт (account.*), категория (category.*) или актив/долг (asset.*).'
              },
              amount: {
                type: 'number',
                description:
                  'Сумма в рублях, как назвал пользователь: «потратил 500» — это 500, а не 50000. Для obligation.pay и transaction.update необязательна: по умолчанию берётся прежняя сумма.'
              },
              date: {
                type: 'string',
                description:
                  'Дата ГГГГ-ММ-ДД. Если день не назван — оставь пустой: запись пойдёт на сегодня.'
              },
              accountId: {
                type: 'string',
                description:
                  'id счёта из списка в контексте. Для obligation.pay/obligation.update можно не указывать — возьмётся счёт платежа.'
              },
              toAccountId: {
                type: 'string',
                description:
                  'id счёта-получателя: только для transaction.transfer и перевода при transaction.update.'
              },
              categoryId: {
                type: 'string',
                description:
                  'id категории из списка в контексте. Для перевода категория не нужна. Не выдумывай id: с неизвестной категорией операция не запишется.'
              },
              payee: {
                type: 'string',
                description: `Кому или за что заплатили: «Пятёрочка», «Аренда», до ${BUDGET_MAX_PAYEE} символов.`
              },
              notes: {
                type: 'string',
                description: `Короткая заметка к операции, до ${BUDGET_MAX_NOTES} символов.`
              },
              id: {
                type: 'string',
                description:
                  'id существующей записи — для transaction.update/delete, obligation.pay/update, account.update, category.update, asset.update.'
              },
              title: {
                type: 'string',
                description: 'Название нового счёта, категории, платежа или актива.'
              },
              balance: {
                type: 'number',
                description: 'Сколько денег уже на новом счёте, в рублях (только account.create).'
              },
              kind: {
                type: 'string',
                enum: [
                  'cash',
                  'card',
                  'bank',
                  'savings',
                  'invest',
                  'income',
                  'expense',
                  'bill',
                  'subscription',
                  'loan',
                  'debt',
                  'asset',
                  'liability'
                ],
                description:
                  'Вид записи: счёт (cash, card, bank, savings, invest), категория (income, expense), платёж (bill, subscription, loan, debt) или актив (asset, liability).'
              },
              group: {
                type: 'string',
                enum: ['needs', 'wants', 'savings'],
                description: 'Группа категории: needs — нужды, wants — желания, savings — накопления.'
              },
              essential: {
                type: 'boolean',
                description: 'Обязательная трата — только для категории расходов.'
              },
              archived: {
                type: 'boolean',
                description: 'true — убрать счёт или категорию в архив, false — вернуть из архива.'
              },
              frequency: {
                type: 'string',
                enum: ['monthly', 'yearly', 'once'],
                description: 'Как часто платить: monthly, yearly или once.'
              },
              dueDay: {
                type: 'number',
                description: 'День месяца для ежемесячного платежа, 1–31.'
              },
              dueDate: {
                type: 'string',
                description:
                  'Дата платежа ГГГГ-ММ-ДД: обязательна для yearly и once, у monthly можно не указывать.'
              },
              active: {
                type: 'boolean',
                description:
                  'false — убрать платёж в архив, true — вернуть в работу (obligation.update).'
              },
              remind: {
                type: 'boolean',
                description: 'false — не напоминать об этом платеже.'
              },
              assetId: {
                type: 'string',
                description:
                  'id актива из контекста: платёж уменьшает остаток этого долга (obligation.create/update).'
              },
              value: {
                type: 'number',
                description: 'Стоимость актива или остаток долга в рублях (asset.create/update).'
              },
              ratePercent: {
                type: 'number',
                description: 'Ставка по долгу в процентах годовых, 0 — без ставки.'
              },
              assetClass: {
                type: 'string',
                description:
                  'Класс актива (estate, transport, tech, invest, other) или долга (mortgage, credit, card, loan, other).'
              }
            }
          }
        }
      }
    }
  }
} as const;
