/**
 * Денежные действия помощника: разбор ответа модели и чистое применение
 * к массивам счетов, категорий, платежей и активов. Модуль без Dexie
 * и Svelte — его проверяет `npm run test:budget`.
 *
 * Главное правило то же, что у календаря: запись без суммы, счёта или
 * с несуществующим id не создаётся никогда, а мусорные действия молча
 * отбрасываются. Модель присылает рубли, в базе деньги живут в копейках,
 * поэтому единственный пересчёт — `rubToKopecks`.
 */
import type {
  BudgetAsset,
  BudgetCategory,
  BudgetObligation,
  BudgetTransaction,
  MoneyAccount
} from '../db/db';
import {
  ACCOUNT_KINDS,
  ACCOUNT_KIND_TITLES,
  ASSET_KINDS,
  ASSET_KIND_TITLES,
  BUDGET_MAX_ACTIONS,
  BUDGET_MAX_NOTES,
  BUDGET_MAX_PAYEE,
  BUDGET_MAX_TITLE,
  CATEGORY_GROUPS,
  CATEGORY_KINDS,
  FREQUENCIES,
  GROUP_TITLES,
  OBLIGATION_KINDS,
  TRANSACTION_TYPE_TITLES,
  normalizeAccount,
  normalizeAsset,
  normalizeCategory,
  normalizeObligation,
  obligationScheduleLabel,
  type AccountKind,
  type AssetKind,
  type CategoryGroup,
  type CategoryKind,
  type Frequency,
  type ObligationKind
} from '../utils/budget.ts';
import { uid } from '../utils/ids.ts';
import { formatMoney, rubToKopecks } from '../utils/money.ts';
import { formatDateRu, text, todayIso, validDate } from '../utils/planner.ts';

export type MoneyTransactionType =
  | 'transaction.expense'
  | 'transaction.income'
  | 'transaction.transfer';

export interface CreateTransactionAction {
  type: MoneyTransactionType;
  /** Сумма в копейках: рубли модели уже пересчитаны. */
  amount: number;
  date: string;
  accountId: string;
  /** Только для перевода. */
  toAccountId: string;
  categoryId: string;
  payee: string;
  notes: string;
}

export interface PayObligationAction {
  type: 'obligation.pay';
  id: string;
  /** 0 — взять сумму из обязательства. */
  amount: number;
  date: string;
  /** Пусто — счёт обязательства. */
  accountId: string;
}

export interface UpdateTransactionAction {
  type: 'transaction.update';
  id: string;
  /** 0 — сумму не меняем. */
  amount: number;
  date: string;
  accountId: string;
  toAccountId: string;
  categoryId: string;
  payee: string;
  notes: string;
}

export interface DeleteTransactionAction {
  type: 'transaction.delete';
  id: string;
}

export interface CreateAccountAction {
  type: 'account.create';
  title: string;
  kind: AccountKind;
  /** Стартовый остаток в копейках: в модели это «сколько уже есть». */
  balance: number;
  notes: string;
}

export interface UpdateAccountAction {
  type: 'account.update';
  id: string;
  title: string;
  kind: AccountKind | '';
  archived: boolean | null;
  notes: string;
}

export interface CreateCategoryAction {
  type: 'category.create';
  title: string;
  kind: CategoryKind;
  group: CategoryGroup;
  essential: boolean | null;
  notes: string;
}

export interface UpdateCategoryAction {
  type: 'category.update';
  id: string;
  title: string;
  kind: CategoryKind | '';
  group: CategoryGroup | '';
  essential: boolean | null;
  archived: boolean | null;
}

export interface CreateObligationAction {
  type: 'obligation.create';
  title: string;
  kind: ObligationKind;
  amount: number;
  frequency: Frequency;
  /** 0 — не задан: возьмём день из `dueDate` или 1. */
  dueDay: number;
  dueDate: string;
  categoryId: string;
  accountId: string;
  assetId: string;
  remind: boolean | null;
  notes: string;
}

export interface UpdateObligationAction {
  type: 'obligation.update';
  id: string;
  title: string;
  kind: ObligationKind | '';
  /** 0 — сумму не меняем. */
  amount: number;
  frequency: Frequency | '';
  dueDay: number;
  dueDate: string;
  categoryId: string;
  accountId: string;
  assetId: string;
  active: boolean | null;
  remind: boolean | null;
  notes: string;
}

export interface CreateAssetAction {
  type: 'asset.create';
  title: string;
  kind: AssetKind;
  assetClass: string;
  value: number;
  ratePercent: number;
  notes: string;
}

export interface UpdateAssetAction {
  type: 'asset.update';
  id: string;
  title: string;
  kind: AssetKind | '';
  assetClass: string;
  /** 0 — стоимость не меняем. */
  value: number;
  ratePercent: number;
  notes: string;
}

export type BudgetAction =
  | CreateTransactionAction
  | UpdateTransactionAction
  | DeleteTransactionAction
  | PayObligationAction
  | CreateAccountAction
  | UpdateAccountAction
  | CreateCategoryAction
  | UpdateCategoryAction
  | CreateObligationAction
  | UpdateObligationAction
  | CreateAssetAction
  | UpdateAssetAction;

function pickOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  const found = text(value) as T;
  return allowed.includes(found) ? found : fallback;
}

function isEmpty(value: unknown): boolean {
  return text(value) === '';
}

function boolOf(value: unknown): boolean | null {
  if (value === true || value === 'true' || value === 1 || value === '1') return true;
  if (value === false || value === 'false' || value === 0 || value === '0') return false;
  return null;
}

function dayOf(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(String(value ?? '').replace(',', '.'));
  if (!Number.isFinite(num)) return 0;
  const day = Math.round(num);
  return day >= 1 && day <= 31 ? day : 0;
}

function rateOf(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(String(value ?? '').replace(',', '.'));
  if (!Number.isFinite(num)) return 0;
  return Math.min(1000, Math.max(0, Math.round(num)));
}

function accountChanged(action: UpdateAccountAction): boolean {
  return action.title !== '' || action.kind !== '' || action.archived !== null || action.notes !== '';
}

function categoryChanged(action: UpdateCategoryAction): boolean {
  return (
    action.title !== '' ||
    action.kind !== '' ||
    action.group !== '' ||
    action.essential !== null ||
    action.archived !== null
  );
}

function obligationChanged(action: UpdateObligationAction): boolean {
  return (
    action.title !== '' ||
    action.kind !== '' ||
    action.amount > 0 ||
    action.frequency !== '' ||
    action.dueDay > 0 ||
    action.dueDate !== '' ||
    action.categoryId !== '' ||
    action.accountId !== '' ||
    action.assetId !== '' ||
    action.active !== null ||
    action.remind !== null
  );
}

function assetChanged(action: UpdateAssetAction): boolean {
  return (
    action.title !== '' ||
    action.kind !== '' ||
    action.assetClass !== '' ||
    action.value > 0 ||
    action.ratePercent > 0 ||
    action.notes !== ''
  );
}

/**
 * Приведение действия к безопасному виду; null — действие отбрасывается.
 * Неизвестная дата не ошибка: деньги записывают «сейчас», поэтому пустая
 * или битая дата означает сегодня — это видно в карточке подтверждения.
 */
export function normalizeBudgetAction(raw: unknown, today = todayIso()): BudgetAction | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  const type = text(source.type);
  const fallbackDate = validDate(today);

  if (type === 'obligation.pay') {
    const id = text(source.id, 64);
    if (!id) return null;
    return {
      type,
      id,
      amount: rubToKopecks(source.amount),
      date: validDate(source.date) || fallbackDate,
      accountId: text(source.accountId, 64)
    };
  }

  if (type === 'transaction.update') {
    const id = text(source.id, 64);
    if (!id) return null;
    const isTransfer = text(source.toAccountId, 64) !== '';
    return {
      type,
      id,
      amount: rubToKopecks(source.amount),
      date: validDate(source.date),
      accountId: text(source.accountId, 64),
      toAccountId: text(source.toAccountId, 64),
      categoryId: isTransfer ? '' : text(source.categoryId, 64),
      payee: text(source.payee ?? source.title, BUDGET_MAX_PAYEE),
      notes: text(source.notes, BUDGET_MAX_NOTES)
    };
  }

  if (type === 'transaction.delete') {
    const id = text(source.id, 64);
    return id ? { type, id } : null;
  }

  if (type === 'account.create') {
    return {
      type,
      title: text(source.title, BUDGET_MAX_TITLE),
      kind: pickOf(source.kind, ACCOUNT_KINDS, 'card'),
      balance: rubToKopecks(source.balance ?? source.amount),
      notes: text(source.notes, BUDGET_MAX_NOTES)
    };
  }

  if (type === 'account.update') {
    const id = text(source.id, 64);
    if (!id) return null;
    const action: UpdateAccountAction = {
      type,
      id,
      title: text(source.title, BUDGET_MAX_TITLE),
      kind: isEmpty(source.kind) ? '' : pickOf(source.kind, ACCOUNT_KINDS, 'card'),
      archived: boolOf(source.archived),
      notes: text(source.notes, BUDGET_MAX_NOTES)
    };
    return accountChanged(action) ? action : null;
  }

  if (type === 'category.create') {
    const title = text(source.title, BUDGET_MAX_TITLE);
    if (!title) return null;
    return {
      type,
      title,
      kind: pickOf(source.kind, CATEGORY_KINDS, 'expense'),
      group: pickOf(source.group, CATEGORY_GROUPS, 'wants'),
      essential: boolOf(source.essential),
      notes: text(source.notes, BUDGET_MAX_NOTES)
    };
  }

  if (type === 'category.update') {
    const id = text(source.id, 64);
    if (!id) return null;
    const action: UpdateCategoryAction = {
      type,
      id,
      title: text(source.title, BUDGET_MAX_TITLE),
      kind: isEmpty(source.kind) ? '' : pickOf(source.kind, CATEGORY_KINDS, 'expense'),
      group: isEmpty(source.group) ? '' : pickOf(source.group, CATEGORY_GROUPS, 'wants'),
      essential: boolOf(source.essential),
      archived: boolOf(source.archived)
    };
    return categoryChanged(action) ? action : null;
  }

  if (type === 'obligation.create') {
    const title = text(source.title, BUDGET_MAX_TITLE);
    if (!title) return null;
    return {
      type,
      title,
      kind: pickOf(source.kind, OBLIGATION_KINDS, 'bill'),
      amount: rubToKopecks(source.amount),
      frequency: pickOf(source.frequency, FREQUENCIES, 'monthly'),
      dueDay: dayOf(source.dueDay ?? source.day),
      dueDate: validDate(source.dueDate),
      categoryId: text(source.categoryId, 64),
      accountId: text(source.accountId, 64),
      assetId: text(source.assetId, 64),
      remind: boolOf(source.remind),
      notes: text(source.notes, BUDGET_MAX_NOTES)
    };
  }

  if (type === 'obligation.update') {
    const id = text(source.id, 64);
    if (!id) return null;
    const action: UpdateObligationAction = {
      type,
      id,
      title: text(source.title, BUDGET_MAX_TITLE),
      kind: isEmpty(source.kind) ? '' : pickOf(source.kind, OBLIGATION_KINDS, 'bill'),
      amount: rubToKopecks(source.amount),
      frequency: isEmpty(source.frequency) ? '' : pickOf(source.frequency, FREQUENCIES, 'monthly'),
      dueDay: dayOf(source.dueDay ?? source.day),
      dueDate: validDate(source.dueDate),
      categoryId: text(source.categoryId, 64),
      accountId: text(source.accountId, 64),
      assetId: text(source.assetId, 64),
      active: boolOf(source.active),
      remind: boolOf(source.remind),
      notes: text(source.notes, BUDGET_MAX_NOTES)
    };
    return obligationChanged(action) ? action : null;
  }

  if (type === 'asset.create') {
    const title = text(source.title, BUDGET_MAX_TITLE);
    if (!title) return null;
    return {
      type,
      title,
      kind: pickOf(source.kind, ASSET_KINDS, 'asset'),
      assetClass: text(source.assetClass ?? source.class, 32),
      value: rubToKopecks(source.value ?? source.amount),
      ratePercent: rateOf(source.ratePercent ?? source.rate),
      notes: text(source.notes, BUDGET_MAX_NOTES)
    };
  }

  if (type === 'asset.update') {
    const id = text(source.id, 64);
    if (!id) return null;
    const action: UpdateAssetAction = {
      type,
      id,
      title: text(source.title, BUDGET_MAX_TITLE),
      kind: isEmpty(source.kind) ? '' : pickOf(source.kind, ASSET_KINDS, 'asset'),
      assetClass: text(source.assetClass ?? source.class, 32),
      value: rubToKopecks(source.value ?? source.amount),
      ratePercent: rateOf(source.ratePercent ?? source.rate),
      notes: text(source.notes, BUDGET_MAX_NOTES)
    };
    return assetChanged(action) ? action : null;
  }


  if (
    type !== 'transaction.expense' &&
    type !== 'transaction.income' &&
    type !== 'transaction.transfer'
  ) {
    return null;
  }

  const amount = rubToKopecks(source.amount);
  if (amount <= 0) return null;
  const accountId = text(source.accountId, 64);
  if (!accountId) return null;
  const isTransfer = type === 'transaction.transfer';
  const toAccountId = isTransfer ? text(source.toAccountId, 64) : '';
  if (isTransfer && (!toAccountId || toAccountId === accountId)) return null;

  return {
    type,
    amount,
    date: validDate(source.date) || fallbackDate,
    accountId,
    toAccountId,
    categoryId: isTransfer ? '' : text(source.categoryId, 64),
    payee: text(source.payee ?? source.title, BUDGET_MAX_PAYEE),
    notes: text(source.notes, BUDGET_MAX_NOTES)
  };
}

/** Что уже есть в приложении — к этому состоянию применяются действия. */
export interface BudgetActionState {
  accounts: MoneyAccount[];
  categories?: BudgetCategory[];
  obligations?: BudgetObligation[];
  assets?: BudgetAsset[];
  transactions?: BudgetTransaction[];
}

export interface TransactionChangeSet {
  put: BudgetTransaction[];
  remove: string[];
  /** id, у которых нужно снять надгробие (отмена удаления). */
  restore?: string[];
}

export interface AssetChangeSet {
  put: BudgetAsset[];
  remove: string[];
  restore?: string[];
}

export interface AccountChangeSet {
  put: MoneyAccount[];
  remove: string[];
  restore?: string[];
}

export interface CategoryChangeSet {
  put: BudgetCategory[];
  remove: string[];
  restore?: string[];
}

export interface ObligationChangeSet {
  put: BudgetObligation[];
  remove: string[];
  restore?: string[];
}

/** Все таблицы, которые может тронуть один ответ помощника. */
export interface BudgetApplyChanges {
  transactions: TransactionChangeSet;
  accounts: AccountChangeSet;
  categories: CategoryChangeSet;
  obligations: ObligationChangeSet;
  assets: AssetChangeSet;
}

export interface AppliedBudgetAction {
  kind:
    | 'expense'
    | 'income'
    | 'transfer'
    | 'pay'
    | 'update'
    | 'delete'
    | 'account'
    | 'category'
    | 'obligation'
    | 'asset';
  /** id созданной или изменённой записи: по нему откат возвращает прежнее. */
  id: string;
  title: string;
  amount: number;
  date: string;
}

export interface BudgetApplyResult {
  changes: BudgetApplyChanges;
  undo: BudgetApplyChanges;
  applied: AppliedBudgetAction[];
  /** Человекочитаемые причины пропуска — показываются под ответом. */
  skipped: string[];
}

function transactionRow(
  action: CreateTransactionAction,
  ts: number,
  id: string
): BudgetTransaction {
  const type =
    action.type === 'transaction.transfer'
      ? 'transfer'
      : action.type === 'transaction.income'
        ? 'income'
        : 'expense';
  return {
    id,
    date: action.date,
    type,
    amount: action.amount,
    accountId: action.accountId,
    toAccountId: action.toAccountId,
    categoryId: action.categoryId,
    payee: action.payee,
    notes: action.notes,
    obligationId: '',
    createdAt: ts,
    updatedAt: ts,
    dirty: 1
  };
}

/**
 * Применяет действия к копиям списков. Возвращает изменения для базы
 * и обратный набор: «Отменить» удаляет созданные записи, возвращает
 * прежние значения и снимает надгробия с удалённых операций.
 *
 * Счета не меняются операциями: остаток считается по журналу, поэтому
 * `account.create` задаёт стартовый остаток, а `account.update` правит
 * только название, вид и архив.
 */
export function applyBudgetActions(
  actions: unknown[],
  state: BudgetActionState,
  options: { now?: number; today?: string; newId?: () => string } = {}
): BudgetApplyResult {
  const draft = beginBudgetActions(state, options);

  for (const raw of Array.isArray(actions) ? actions : []) {
    if (draft.used >= BUDGET_MAX_ACTIONS) {
      draft.skipped.push(`Слишком много денежных действий: записаны первые ${BUDGET_MAX_ACTIONS}`);
      break;
    }

    const action = normalizeBudgetAction(raw, draft.today);
    if (!action) {
      draft.skipped.push('Непонятное денежное действие пропущено');
      continue;
    }

    switch (action.type) {
      case 'transaction.expense':
      case 'transaction.income':
      case 'transaction.transfer':
        createTransaction(draft, action);
        break;
      case 'transaction.update':
        updateTransaction(draft, action);
        break;
      case 'transaction.delete':
        deleteTransaction(draft, action);
        break;
      case 'obligation.pay':
        payObligation(draft, action);
        break;
      case 'obligation.create':
      case 'obligation.update':
        changeObligation(draft, action);
        break;
      case 'account.create':
      case 'account.update':
        changeAccount(draft, action);
        break;
      case 'category.create':
      case 'category.update':
        changeCategory(draft, action);
        break;
      case 'asset.create':
      case 'asset.update':
        changeAsset(draft, action);
        break;
    }
  }

  return finishBudgetActions(draft);
}

/** Черновик ответа: копии справочников и журнала, к которым применяются действия. */
interface BudgetDraft {
  ts: number;
  today: string;
  newId: () => string;
  used: number;
  accounts: Map<string, MoneyAccount>;
  categories: Map<string, BudgetCategory>;
  obligations: Map<string, BudgetObligation>;
  assets: Map<string, BudgetAsset>;
  transactions: Map<string, BudgetTransaction>;
  accountOriginals: Map<string, MoneyAccount>;
  categoryOriginals: Map<string, BudgetCategory>;
  obligationOriginals: Map<string, BudgetObligation>;
  assetOriginals: Map<string, BudgetAsset>;
  transactionOriginals: Map<string, BudgetTransaction>;
  createdAccounts: Set<string>;
  createdCategories: Set<string>;
  createdObligations: Set<string>;
  createdAssets: Set<string>;
  createdTransactions: BudgetTransaction[];
  removedTransactions: string[];
  accountPuts: MoneyAccount[];
  categoryPuts: BudgetCategory[];
  obligationPuts: BudgetObligation[];
  assetPuts: BudgetAsset[];
  transactionPuts: BudgetTransaction[];
  applied: AppliedBudgetAction[];
  skipped: string[];
}

function beginBudgetActions(
  state: BudgetActionState,
  options: { now?: number; today?: string; newId?: () => string }
): BudgetDraft {
  const ts = options.now ?? Date.now();
  return {
    ts,
    today: validDate(options.today) || todayIso(ts),
    newId: options.newId ?? (() => uid('tx')),
    used: 0,
    accounts: new Map(state.accounts.map((row) => [row.id, row])),
    categories: new Map((state.categories ?? []).map((row) => [row.id, row])),
    obligations: new Map((state.obligations ?? []).map((row) => [row.id, row])),
    assets: new Map((state.assets ?? []).map((row) => [row.id, row])),
    transactions: new Map((state.transactions ?? []).map((row) => [row.id, row])),
    accountOriginals: new Map(),
    categoryOriginals: new Map(),
    obligationOriginals: new Map(),
    assetOriginals: new Map(),
    transactionOriginals: new Map(),
    createdAccounts: new Set(),
    createdCategories: new Set(),
    createdObligations: new Set(),
    createdAssets: new Set(),
    createdTransactions: [],
    removedTransactions: [],
    accountPuts: [],
    categoryPuts: [],
    obligationPuts: [],
    assetPuts: [],
    transactionPuts: [],
    applied: [],
    skipped: []
  };
}

/** Новая запись в конец списка: порядок справочников — целое число. */
function nextOrder(rows: { order: number }[]): number {
  return rows.reduce((max, row) => Math.max(max, row.order + 1), 0);
}

/** Счёт существует, не в архиве; иначе причина пропуска уже записана. */
function activeAccount(draft: BudgetDraft, id: string): MoneyAccount | undefined {
  const account = draft.accounts.get(id);
  if (!account) {
    draft.skipped.push(`Счёт не найден: ${id}`);
    return undefined;
  }
  if (account.archived) {
    draft.skipped.push(`Счёт «${account.title}» в архиве`);
    return undefined;
  }
  return account;
}

/** Категория и счёт платежа — только из справочника; пустая ссылка допустима. */
function refsOk(draft: BudgetDraft, categoryId: string, accountId: string, assetId: string): boolean {
  if (categoryId && !draft.categories.has(categoryId)) {
    draft.skipped.push(`Категория не найдена: ${categoryId}`);
    return false;
  }
  if (accountId && !draft.accounts.has(accountId)) {
    draft.skipped.push(`Счёт не найден: ${accountId}`);
    return false;
  }
  if (assetId && !draft.assets.has(assetId)) {
    draft.skipped.push(`Актив не найден: ${assetId}`);
    return false;
  }
  return true;
}

/** Оплата платежа: расход со ссылкой на платёж и уменьшение остатка долга. */
function payObligation(draft: BudgetDraft, action: PayObligationAction): void {
  const obligation = draft.obligations.get(action.id);
  if (!obligation) {
    draft.skipped.push(`Платёж не найден: ${action.id}`);
    return;
  }
  if (obligation.active === false) {
    draft.skipped.push(`Платёж «${obligation.title}» в архиве`);
    return;
  }
  const accountId = action.accountId || obligation.accountId;
  const account = accountId ? activeAccount(draft, accountId) : undefined;
  if (!account) {
    draft.skipped.push(`Счёт для платежа «${obligation.title}» не найден`);
    return;
  }
  const amount = action.amount || obligation.amount;
  if (amount <= 0) {
    draft.skipped.push(`У платежа «${obligation.title}» нет суммы`);
    return;
  }

  const row: BudgetTransaction = {
    id: draft.newId(),
    date: action.date,
    type: 'expense',
    amount,
    accountId: account.id,
    toAccountId: '',
    categoryId: obligation.categoryId,
    payee: obligation.title,
    notes: '',
    obligationId: obligation.id,
    createdAt: draft.ts,
    updatedAt: draft.ts,
    dirty: 1
  };
  draft.transactionPuts.push(row);
  draft.createdTransactions.push(row);
  draft.transactions.set(row.id, row);

  if (obligation.assetId) {
    const linked = draft.assets.get(obligation.assetId);
    if (linked) {
      if (!draft.assetOriginals.has(linked.id)) draft.assetOriginals.set(linked.id, { ...linked });
      const next: BudgetAsset = {
        ...linked,
        value: Math.max(0, linked.value - amount),
        updatedAt: draft.ts,
        dirty: 1
      };
      draft.assets.set(next.id, next);
      draft.assetPuts.push(next);
    }
  }

  draft.used += 1;
  draft.applied.push({ kind: 'pay', id: row.id, title: obligation.title, amount, date: row.date });
}

function createTransaction(
  draft: BudgetDraft,
  action: CreateTransactionAction
): void {
  const account = activeAccount(draft, action.accountId);
  if (!account) return;

  if (action.type === 'transaction.transfer') {
    const target = draft.accounts.get(action.toAccountId);
    if (!target) {
      draft.skipped.push(`Счёт получателя не найден: ${action.toAccountId}`);
      return;
    }
    if (target.archived) {
      draft.skipped.push(`Счёт получателя «${target.title}» в архиве`);
      return;
    }
  }

  if (action.categoryId && !draft.categories.has(action.categoryId)) {
    draft.skipped.push(`Категория не найдена: ${action.categoryId}`);
    return;
  }

  const row = transactionRow(action, draft.ts, draft.newId());
  draft.transactionPuts.push(row);
  draft.createdTransactions.push(row);
  draft.transactions.set(row.id, row);
  draft.used += 1;

  const category = row.categoryId ? draft.categories.get(row.categoryId) : undefined;
  draft.applied.push({
    kind: row.type === 'transfer' ? 'transfer' : row.type === 'income' ? 'income' : 'expense',
    id: row.id,
    title: row.payee || category?.title || TRANSACTION_TYPE_TITLES[row.type] || '',
    amount: row.amount,
    date: row.date
  });
}

/** Правка операции: меняются только переданные поля, тип и связь с платежом — нет. */
function updateTransaction(draft: BudgetDraft, action: UpdateTransactionAction): void {
  const current = draft.transactions.get(action.id);
  if (!current) {
    draft.skipped.push(`Операция не найдена: ${action.id}`);
    return;
  }

  const accountId = action.accountId || current.accountId;
  const account = activeAccount(draft, accountId);
  if (!account) return;

  const isTransfer = current.type === 'transfer';
  const toAccountId = action.toAccountId || current.toAccountId;
  if (isTransfer) {
    if (toAccountId === accountId) {
      draft.skipped.push('Перевод сам в себя невозможен');
      return;
    }
    const target = activeAccount(draft, toAccountId);
    if (!target) return;
  }
  if (action.categoryId && !draft.categories.has(action.categoryId)) {
    draft.skipped.push(`Категория не найдена: ${action.categoryId}`);
    return;
  }

  const next: BudgetTransaction = {
    ...current,
    amount: action.amount || current.amount,
    date: action.date || current.date,
    accountId,
    toAccountId: isTransfer ? toAccountId : '',
    categoryId: isTransfer ? '' : action.categoryId || current.categoryId,
    payee: action.payee || current.payee,
    notes: action.notes || current.notes,
    updatedAt: draft.ts,
    dirty: 1
  };

  draft.transactionOriginals.set(current.id, { ...current });
  draft.transactions.set(next.id, next);
  draft.transactionPuts.push(next);
  draft.used += 1;

  const category = next.categoryId ? draft.categories.get(next.categoryId) : undefined;
  draft.applied.push({
    kind: 'update',
    id: next.id,
    title: next.payee || category?.title || TRANSACTION_TYPE_TITLES[next.type] || '',
    amount: next.amount,
    date: next.date
  });
}

function deleteTransaction(draft: BudgetDraft, action: DeleteTransactionAction): void {
  const current = draft.transactions.get(action.id);
  if (!current) {
    draft.skipped.push(`Операция не найдена: ${action.id}`);
    return;
  }

  draft.transactionOriginals.set(current.id, { ...current });
  draft.transactions.delete(current.id);
  draft.removedTransactions.push(current.id);
  draft.used += 1;

  const category = current.categoryId ? draft.categories.get(current.categoryId) : undefined;
  draft.applied.push({
    kind: 'delete',
    id: current.id,
    title: current.payee || category?.title || TRANSACTION_TYPE_TITLES[current.type] || '',
    amount: current.amount,
    date: current.date
  });
}

function changeAccount(
  draft: BudgetDraft,
  action: CreateAccountAction | UpdateAccountAction
): void {
  if (action.type === 'account.create') {
    const row: MoneyAccount = {
      id: draft.newId(),
      ...normalizeAccount({
        title: action.title,
        kind: action.kind,
        openingBalance: action.balance,
        notes: action.notes
      }),
      order: nextOrder([...draft.accounts.values()]),
      createdAt: draft.ts,
      updatedAt: draft.ts,
      dirty: 1
    };
    draft.accounts.set(row.id, row);
    draft.createdAccounts.add(row.id);
    draft.accountPuts.push(row);
    draft.used += 1;
    draft.applied.push({
      kind: 'account',
      id: row.id,
      title: row.title,
      amount: row.openingBalance,
      date: draft.today
    });
    return;
  }

  const current = draft.accounts.get(action.id);
  if (!current) {
    draft.skipped.push(`Счёт не найден: ${action.id}`);
    return;
  }

  const next: MoneyAccount = {
    ...current,
    title: action.title || current.title,
    kind: action.kind || current.kind,
    archived: action.archived ?? current.archived,
    notes: action.notes || current.notes,
    updatedAt: draft.ts,
    dirty: 1
  };

  draft.accountOriginals.set(current.id, { ...current });
  draft.accounts.set(next.id, next);
  draft.accountPuts.push(next);
  draft.used += 1;
  draft.applied.push({
    kind: 'account',
    id: next.id,
    title: next.title,
    amount: 0,
    date: draft.today
  });
}

function changeCategory(
  draft: BudgetDraft,
  action: CreateCategoryAction | UpdateCategoryAction
): void {
  if (action.type === 'category.create') {
    const row: BudgetCategory = {
      id: draft.newId(),
      ...normalizeCategory({
        title: action.title,
        kind: action.kind,
        group: action.group,
        essential: action.essential ?? undefined
      }),
      order: nextOrder([...draft.categories.values()]),
      createdAt: draft.ts,
      updatedAt: draft.ts,
      dirty: 1
    };
    draft.categories.set(row.id, row);
    draft.createdCategories.add(row.id);
    draft.categoryPuts.push(row);
    draft.used += 1;
    draft.applied.push({
      kind: 'category',
      id: row.id,
      title: row.title,
      amount: 0,
      date: draft.today
    });
    return;
  }

  const current = draft.categories.get(action.id);
  if (!current) {
    draft.skipped.push(`Категория не найдена: ${action.id}`);
    return;
  }

  const next: BudgetCategory = {
    ...current,
    ...normalizeCategory({
      title: action.title || current.title,
      kind: action.kind || current.kind,
      group: action.group || current.group,
      essential: action.essential ?? current.essential,
      icon: current.icon
    }),
    archived: action.archived ?? current.archived,
    order: current.order,
    updatedAt: draft.ts,
    dirty: 1
  };

  draft.categoryOriginals.set(current.id, { ...current });
  draft.categories.set(next.id, next);
  draft.categoryPuts.push(next);
  draft.used += 1;
  draft.applied.push({
    kind: 'category',
    id: next.id,
    title: next.title,
    amount: 0,
    date: draft.today
  });
}

function changeObligation(
  draft: BudgetDraft,
  action: CreateObligationAction | UpdateObligationAction
): void {
  const current = action.type === 'obligation.create' ? undefined : draft.obligations.get(action.id);
  if (action.type === 'obligation.update' && !current) {
    draft.skipped.push(`Платёж не найден: ${action.id}`);
    return;
  }

  const categoryId = action.categoryId || current?.categoryId || '';
  const accountId = action.accountId || current?.accountId || '';
  const assetId = action.assetId || current?.assetId || '';
  if (!refsOk(draft, categoryId, accountId, assetId)) return;

  const frequency = action.frequency || current?.frequency || 'monthly';
  const dueDate = action.dueDate || current?.dueDate || '';
  const actionId = action.type === 'obligation.update' ? action.id : '';
  const label = action.title || current?.title || actionId || 'платежа';
  const amount = action.amount || current?.amount || 0;
  if (amount <= 0) {
    draft.skipped.push(`У платежа «${label}» нет суммы`);
    return;
  }
  if (frequency !== 'monthly' && !dueDate) {
    draft.skipped.push(`Платежу «${label}» нужна дата`);
    return;
  }

  const data = normalizeObligation({
    title: action.title || current?.title || '',
    kind: action.kind || current?.kind || 'bill',
    amount,
    frequency,
    dueDay: action.dueDay || current?.dueDay || Number(dueDate.slice(8)) || 1,
    dueDate,
    active: (action.type === 'obligation.update' ? action.active : null) ?? current?.active ?? true,
    remind: action.remind ?? current?.remind ?? true,
    categoryId,
    accountId,
    assetId,
    notes: action.notes || current?.notes || ''
  });

  const row: BudgetObligation = current
    ? { ...current, ...data, updatedAt: draft.ts, dirty: 1 }
    : {
        id: draft.newId(),
        ...data,
        createdAt: draft.ts,
        updatedAt: draft.ts,
        dirty: 1
      };

  if (current) draft.obligationOriginals.set(current.id, { ...current });
  else draft.createdObligations.add(row.id);
  draft.obligations.set(row.id, row);
  draft.obligationPuts.push(row);
  draft.used += 1;
  draft.applied.push({
    kind: 'obligation',
    id: row.id,
    title: row.title,
    amount: row.amount,
    date: draft.today
  });
}

function changeAsset(
  draft: BudgetDraft,
  action: CreateAssetAction | UpdateAssetAction
): void {
  const current = action.type === 'asset.create' ? undefined : draft.assets.get(action.id);
  if (action.type === 'asset.update' && !current) {
    draft.skipped.push(`Актив не найден: ${action.id}`);
    return;
  }

  const data = normalizeAsset({
    title: action.title || current?.title || '',
    kind: action.kind || current?.kind || 'asset',
    assetClass: action.assetClass || current?.assetClass || '',
    value: action.value || current?.value || 0,
    ratePercent: action.ratePercent || current?.ratePercent || 0,
    notes: action.notes || current?.notes || ''
  });

  const row: BudgetAsset = current
    ? { ...current, ...data, updatedAt: draft.ts, dirty: 1 }
    : {
        id: draft.newId(),
        ...data,
        createdAt: draft.ts,
        updatedAt: draft.ts,
        dirty: 1
      };

  if (current) draft.assetOriginals.set(current.id, { ...current });
  else draft.createdAssets.add(row.id);
  draft.assets.set(row.id, row);
  draft.assetPuts.push(row);
  draft.used += 1;
  draft.applied.push({
    kind: 'asset',
    id: row.id,
    title: row.title,
    amount: row.value,
    date: draft.today
  });
}

function finishBudgetActions(draft: BudgetDraft): BudgetApplyResult {
  return {
    changes: {
      transactions: { put: draft.transactionPuts, remove: draft.removedTransactions },
      accounts: { put: draft.accountPuts, remove: [] },
      categories: { put: draft.categoryPuts, remove: [] },
      obligations: { put: draft.obligationPuts, remove: [] },
      assets: { put: draft.assetPuts, remove: [] }
    },
    undo: {
      transactions: {
        put: [...draft.transactionOriginals.values()],
        remove: draft.createdTransactions.map((row) => row.id),
        restore: [...draft.removedTransactions]
      },
      accounts: { put: [...draft.accountOriginals.values()], remove: [...draft.createdAccounts] },
      categories: {
        put: [...draft.categoryOriginals.values()],
        remove: [...draft.createdCategories]
      },
      obligations: {
        put: [...draft.obligationOriginals.values()],
        remove: [...draft.createdObligations]
      },
      assets: { put: [...draft.assetOriginals.values()], remove: [...draft.createdAssets] }
    },
    applied: draft.applied,
    skipped: draft.skipped
  };
}


export function describeBudgetActions(
  actions: unknown[],
  state: BudgetActionState,
  today = todayIso()
): string[] {
  const accounts = new Map(state.accounts.map((account) => [account.id, account.title]));
  const categories = new Map(
    (state.categories ?? []).map((category) => [category.id, category.title])
  );
  const obligations = new Map((state.obligations ?? []).map((item) => [item.id, item]));
  const assets = new Map((state.assets ?? []).map((asset) => [asset.id, asset.title]));
  const transactions = new Map((state.transactions ?? []).map((row) => [row.id, row]));

  return actions.map((raw) => {
    const action = normalizeBudgetAction(raw, today);
    if (!action) return 'Непонятное денежное действие — пропущено';

    switch (action.type) {
      case 'obligation.pay': {
        const obligation = obligations.get(action.id);
        const amount = action.amount || obligation?.amount || 0;
        return `Оплатить платёж «${obligation?.title ?? action.id}» — ${formatMoney(amount)}, ${formatDateRu(action.date)}`;
      }
      case 'transaction.transfer': {
        const account = accounts.get(action.accountId) ?? action.accountId;
        const target = accounts.get(action.toAccountId) ?? action.toAccountId;
        return `Перевести ${formatMoney(action.amount)} с «${account}» на «${target}», ${formatDateRu(action.date)}`;
      }
      case 'transaction.expense':
      case 'transaction.income': {
        const account = accounts.get(action.accountId) ?? action.accountId;
        const kind = action.type === 'transaction.income' ? 'доход' : 'расход';
        const category = action.categoryId ? categories.get(action.categoryId) : '';
        const what = action.payee || category;
        const subject = what ? ` «${what}»` : '';
        return `Записать ${kind}${subject} ${formatMoney(action.amount)} на «${account}», ${formatDateRu(action.date)}`;
      }
      case 'transaction.update': {
        const current = transactions.get(action.id);
        const category = action.categoryId ? categories.get(action.categoryId) : '';
        const title =
          action.payee ||
          category ||
          current?.payee ||
          (current?.categoryId ? categories.get(current.categoryId) : '') ||
          'операцию';
        const amount = action.amount > 0 ? ` ${formatMoney(action.amount)}` : '';
        const date = action.date ? `, ${formatDateRu(action.date)}` : '';
        return `Поправить операцию «${title}»${amount}${date}`;
      }
      case 'transaction.delete': {
        const current = transactions.get(action.id);
        const category = current?.categoryId ? categories.get(current.categoryId) : '';
        const title =
          current?.payee ||
          category ||
          TRANSACTION_TYPE_TITLES[current?.type ?? 'expense'] ||
          action.id;
        return `Удалить операцию «${title}»`;
      }
      case 'account.create': {
        const money = action.balance > 0 ? ` — ${formatMoney(action.balance)}` : '';
        return `Добавить счёт «${action.title || ACCOUNT_KIND_TITLES[action.kind]}» (${ACCOUNT_KIND_TITLES[action.kind]})${money}`;
      }
      case 'account.update': {
        const title = action.title || accounts.get(action.id) || action.id;
        if (action.archived === true) return `Архивировать счёт «${title}»`;
        if (action.archived === false) return `Вернуть счёт «${title}» из архива`;
        return `Изменить счёт «${title}»`;
      }
      case 'category.create':
        return `Добавить категорию «${action.title}» — ${GROUP_TITLES[action.group]}`;
      case 'category.update': {
        const title = action.title || categories.get(action.id) || action.id;
        if (action.archived === true) return `Архивировать категорию «${title}»`;
        if (action.archived === false) return `Вернуть категорию «${title}» из архива`;
        return `Изменить категорию «${title}»`;
      }
      case 'obligation.create':
        return `Добавить платёж «${action.title}» — ${formatMoney(action.amount)}, ${obligationScheduleLabel({
          id: '',
          frequency: action.frequency,
          dueDay: action.dueDay,
          dueDate: action.dueDate
        })}`;
      case 'obligation.update': {
        const title = action.title || obligations.get(action.id)?.title || action.id;
        if (action.active === false) return `Убрать платёж «${title}» в архив`;
        if (action.active === true) return `Вернуть платёж «${title}» из архива`;
        return `Изменить платёж «${title}»`;
      }
      case 'asset.create': {
        const kind = ASSET_KIND_TITLES[action.kind];
        return `Добавить ${kind.toLowerCase()} «${action.title}» — ${formatMoney(action.value)}`;
      }
      case 'asset.update': {
        const title = action.title || assets.get(action.id) || action.id;
        return `Изменить актив «${title}»`;
      }
    }
  });
}
