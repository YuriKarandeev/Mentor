/**
 * Проверки проектов и канбана: колонки, порядок карточек, перемещение,
 * прогресс, подписи, обмен с облаком, а также действия помощника с проектами
 * и карточками (src/lib/api/project-actions.ts, src/lib/api/project-tools.ts,
 * src/lib/api/prompts.ts).
 *
 * Чистые функции: без браузера, Dexie, сети и ключа API.
 * Запуск: npm run test:projects
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

let total = 0;
const failures = [];
const check = (ok, message) => {
  total += 1;
  if (!ok) failures.push(message);
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${message}`);
};

const load = (file) => import(pathToFileURL(path.resolve(file)).href);

const util = await load('src/lib/utils/projects.ts');
const model = await load('src/lib/sync/model.ts');

const {
  CARD_COLUMNS,
  COLUMN_LABELS,
  PROJECT_TABS,
  PROJECT_TAB_LABELS,
  boardOf,
  boardProgress,
  cardsIn,
  compareCards,
  compareProjects,
  dueLabel,
  isFinished,
  nextOrder,
  normalizeColumn,
  normalizeOrder,
  parseProjectsPath,
  planMove,
  planShift,
  projectSpan,
  projectsOnTab,
  projectsPath,
  projectTab,
  spanLabel
} = util;

/* ---------- колонки и порядок ---------- */

check(CARD_COLUMNS.join() === 'todo,doing,done', 'колонки идут слева направо: todo, doing, done');
check(COLUMN_LABELS.doing === 'В работе', 'подпись средней колонки');
check(normalizeColumn('doing') === 'doing' && normalizeColumn('done') === 'done', 'известные колонки сохраняются');
check(normalizeColumn('later') === 'todo' && normalizeColumn(undefined) === 'todo', 'неизвестная колонка становится «Надо»');
check(normalizeOrder(3.4) === 3 && normalizeOrder(-2) === 0, 'порядок — целое неотрицательное число');
check(normalizeOrder('мусор') === 0, 'мусор вместо порядка становится 0');

const cards = [
  { id: 'c', projectId: 'p1', column: 'todo', order: 2 },
  { id: 'a', projectId: 'p1', column: 'todo', order: 0 },
  { id: 'b', projectId: 'p1', column: 'todo', order: 1 },
  { id: 'd', projectId: 'p1', column: 'doing', order: 0 },
  { id: 'e', projectId: 'p2', column: 'done', order: 0 }
];

check(compareCards(cards[0], cards[1]) > 0, 'compareCards: меньший order идёт первым');
check(cardsIn(cards, 'todo').map((card) => card.id).join() === 'a,b,c', 'cardsIn сортирует колонку');
check(cardsIn(cards, 'done').length === 1, 'cardsIn не смешивает колонки');

const board = boardOf(cards, 'p1');
check(board.todo.length === 3 && board.doing.length === 1 && board.done.length === 0, 'boardOf группирует карточки проекта');
check(boardOf(cards, 'p2').todo.length === 0, 'boardOf не берёт карточки чужого проекта');

check(nextOrder(cards, 'todo') === 3, 'nextOrder продолжает нумерацию колонки');
check(nextOrder(boardOf(cards, 'p2').todo, 'todo') === 0, 'пустая колонка начинается с 0');

const stats = boardProgress(cards.filter((card) => card.projectId === 'p1'));
check(stats.done === 0 && stats.total === 4 && stats.pct === 0, 'прогресс пустой доски');
check(boardProgress([{ id: 'x', column: 'done', order: 0 }, { id: 'y', column: 'todo', order: 0 }]).pct === 50, 'прогресс считает «Готово»');
check(boardProgress([]).pct === 0, 'пустая доска не делит на ноль');

/* ---------- перемещение карточек ---------- */

const intoDoing = planMove(cards, 'b', 'doing');
check(intoDoing.length === 1 && intoDoing[0].id === 'b' && intoDoing[0].column === 'doing' && intoDoing[0].order === 1, 'перенос в другую колонку ставит карточку в конец');
check(!intoDoing.some((patch) => patch.id === 'd'), 'порядок карточки, которая уже на месте, не переписывается');

const toEnd = planMove(cards, 'b', 'todo');
check(toEnd.length === 2 && toEnd.some((patch) => patch.id === 'b' && patch.order === 2), 'перенос внутри колонки отправляет карточку в конец');
check(!toEnd.some((patch) => patch.id === 'a' && patch.order === 0), 'первая карточка колонки не переписывается зря');

check(planMove(cards, 'нет-такой', 'doing').length === 0, 'перенос неизвестной карточки ничего не делает');

const up = planShift(cards, 'b', -1);
check(up.length === 2 && up.some((p) => p.id === 'b' && p.order === 0) && up.some((p) => p.id === 'a' && p.order === 1), 'сдвиг вверх меняет местами с соседом');
check(planShift(cards, 'a', -1).length === 0, 'выше первой карточки не подняться');
check(planShift(cards, 'c', 1).length === 0, 'ниже последней карточки не опуститься');

const down = planShift(cards, 'a', 1);
check(down.some((p) => p.id === 'a' && p.order === 1) && down.some((p) => p.id === 'b' && p.order === 0), 'сдвиг вниз меняет местами с соседом');

/* ---------- проекты ---------- */

const project = (title, status, dueDate, createdAt = 1) => ({ title, status, dueDate, createdAt });

check(compareProjects(project('A', 'active', ''), project('B', 'paused', '')) < 0, 'активный проект выше проекта на паузе');
check(compareProjects(project('A', 'paused', ''), project('B', 'done', '')) < 0, 'пауза выше завершённого');
check(compareProjects(project('A', 'active', '2026-12-01'), project('B', 'active', '')) < 0, 'ближайший срок идёт первым');
check(compareProjects(project('A', 'active', ''), project('B', 'active', '')) < 0, 'при равных условиях решает дата создания');

check(dueLabel('2026-12-01') === 'до 01.12.2026', 'подпись срока читается по-русски');
check(dueLabel('') === '', 'без срока подписи нет');

/* ---------- подвкладки: текущие и завершённые ---------- */

check(PROJECT_TABS.join() === 'active,done', 'подвкладки идут в порядке «В работе», «Завершённые»');
check(PROJECT_TAB_LABELS.done === 'Завершённые', 'подпись подвкладки завершённых проектов');
check(isFinished({ status: 'done' }) && !isFinished({ status: 'active' }), 'завершённый проект распознаётся по статусу');
check(projectTab({ status: 'done' }) === 'done', 'завершённый проект попадает на подвкладку «Завершённые»');
check(
  projectTab({ status: 'active' }) === 'active' && projectTab({ status: 'paused' }) === 'active',
  'активный проект и пауза остаются на подвкладке «В работе»'
);
check(projectTab({ status: 'мусор' }) === 'active', 'неизвестный статус не уводит проект в завершённые');

const projectsByStatus = [
  { id: 'a', status: 'active' },
  { id: 'b', status: 'done' },
  { id: 'c', status: 'paused' },
  { id: 'd', status: 'done' }
];
check(
  projectsOnTab(projectsByStatus, 'done').map((item) => item.id).join() === 'b,d',
  'на подвкладке «Завершённые» только проекты со статусом «завершён»'
);
check(
  projectsOnTab(projectsByStatus, 'active').map((item) => item.id).join() === 'a,c',
  'на подвкладке «В работе» активные проекты и пауза'
);
check(
  projectsOnTab(projectsByStatus, 'done') !== projectsByStatus && projectsByStatus.length === 4,
  'фильтр подвкладки не меняет исходный список проектов'
);
check(projectsOnTab([], 'done').length === 0, 'пустой список даёт пустую подвкладку');
// «Вернуть в работу» — это смена статуса: проект возвращается на подвкладку «В работе».
const finishedRow = { id: 'r', status: 'done' };
const reopenedRow = { ...finishedRow, status: 'active' };
check(
  !isFinished(reopenedRow) && projectTab(reopenedRow) === 'active',
  '«Вернуть в работу» переводит проект на подвкладку «В работе»'
);
check(
  projectsOnTab([reopenedRow], 'done').length === 0 && projectsOnTab([reopenedRow], 'active').length === 1,
  'после возврата проект не остаётся в «Завершённых»'
);
check(isFinished(finishedRow), 'исходный проект до возврата считается завершённым');

/* ---------- адрес подвкладки: deep links и перезагрузка ---------- */

check(projectsPath('active') === '/projects', 'адрес «В работе» — общий раздел без хвоста');
check(projectsPath('done') === '/projects/done', 'у «Завершённых» свой адрес — ссылку можно сохранить');
const tailOf = (path) => path.split('/').filter(Boolean).slice(1);
check(
  PROJECT_TABS.every((tab) => parseProjectsPath(tailOf(projectsPath(tab))).tab === tab),
  'адрес подвкладки читается обратно тем же табом'
);
check(
  parseProjectsPath([]).id === '' && parseProjectsPath([]).tab === 'active',
  'пустой адрес открывает «В работе»'
);
check(parseProjectsPath(['done']).tab === 'done', 'адрес #/projects/done открывает «Завершённые»');
check(parseProjectsPath(['active']).tab === 'active', 'адрес #/projects/active открывает «В работе»');
const parsedOldLink = parseProjectsPath(['proj_abc']);
check(
  parsedOldLink.id === 'proj_abc' && parsedOldLink.tab === 'active',
  'старая ссылка #/projects/<id> работает и открывает «В работе»'
);
check(parseProjectsPath(['proj%20x']).id === 'proj x', 'процентная запись в id раскодируется');
check(parseProjectsPath(['proj%']).id === '', 'битая процентная запись не роняет роутер');
check(parseProjectsPath(['proj_x', 'done']).id === 'proj_x', 'лишний хвост адреса не мешает открыть проект');

const datedSpan = projectSpan(
  { startDate: '2026-03-01', dueDate: '2026-04-30', createdAt: 1 },
  [{ dueDate: '2026-05-01' }]
);
check(
  datedSpan.start === '2026-03-01' && datedSpan.end === '2026-04-30',
  'полоса проекта начинается в начале и заканчивается сроком проекта'
);
check(!datedSpan.undated, 'проект с датами не уходит в «Без даты»');
check(
  projectSpan({ startDate: '', dueDate: '', createdAt: 1 }).undated,
  'проект без дат и без карточек остаётся без даты'
);
check(
  projectSpan({ startDate: '', dueDate: '', createdAt: 1 }, [{ dueDate: '2026-05-01' }]).end === '2026-05-01',
  'срок последней карточки подсказывает конец полосы'
);
check(spanLabel('2026-03-01', '2026-04-30') === '01.03 – 30.04.2026', 'подпись дат проекта в одном году');

/* ---------- обмен с облаком ---------- */

const projectRow = {
  id: 'p1',
  title: 'Ремонт',
  goal: 'Новая кухня',
  notes: '',
  status: 'active',
  startDate: '2026-11-01',
  dueDate: '2026-12-01',
  createdAt: 1,
  updatedAt: 2,
  dirty: 1
};
const remoteProject = model.toRemoteProject(projectRow);
check(!('dirty' in remoteProject) && remoteProject.title === 'Ремонт', 'проект в облако без служебного dirty');
check(remoteProject.dueDate === '2026-12-01', 'срок проекта уходит в облако');
check(remoteProject.startDate === '2026-11-01', 'начало проекта уходит в облако');

const brokenProject = model.fromRemoteProject('p1', {
  title: 'Ремонт',
  status: 'в работе',
  dueDate: '2026-02-30',
  updatedAt: 5
});
check(brokenProject.status === 'active', 'неизвестный статус из облака становится активным');
check(brokenProject.dueDate === '', 'несуществующая дата из облака отбрасывается');
check(brokenProject.startDate === '', 'без начала проекта из облака поле остаётся пустой строкой');

const partialProject = model.fromRemoteProject('p2', {
  title: 'Дача',
  startDate: '2026-05-01',
  dueDate: '2026-09-30',
  updatedAt: 5
});
check(
  partialProject.startDate === '2026-05-01' && partialProject.dueDate === '2026-09-30',
  'начало и срок читаются из облака'
);

const cardRow = {
  id: 'c1',
  projectId: 'p1',
  title: 'Купить краску',
  notes: '',
  column: 'doing',
  order: 2,
  dueDate: '',
  createdAt: 1,
  updatedAt: 2,
  dirty: 1
};
const remoteCard = model.toRemoteProjectCard(cardRow);
check(remoteCard.column === 'doing' && remoteCard.order === 2, 'колонка и порядок уходят в облако');
check(!('dirty' in remoteCard), 'карточка в облако без служебного dirty');

const brokenCard = model.fromRemoteProjectCard('c2', {
  projectId: 'p1',
  title: 'Карточка',
  column: 'later',
  order: 'мусор',
  updatedAt: 3
});
check(brokenCard.column === 'todo' && brokenCard.order === 0, 'битые колонка и порядок из облака нормализуются');

const orphan = model.fromRemoteProjectCard('c3', { title: 'Без проекта', updatedAt: 3 });
check(orphan.projectId === '', 'карточка без проекта не получает выдуманную ссылку');

check(model.collectionForTombstone('project') === 'projects', 'надгробие проекта указывает на коллекцию projects');
check(model.collectionForTombstone('projectCard') === 'projectCards', 'надгробие карточки указывает на projectCards');

/* ---------- действия помощника с проектами ---------- */

const projectActionsApi = await load('src/lib/api/project-actions.ts');
const projectToolsApi = await load('src/lib/api/project-tools.ts');
const promptsApi = await load('src/lib/api/prompts.ts');

const { applyProjectActions, describeProjectActions, normalizeProjectAction } = projectActionsApi;

const meta = { goal: '', notes: '', startDate: '', dueDate: '', createdAt: 1, updatedAt: 1, dirty: 0 };
const boardState = {
  projects: [
    {
      ...meta,
      id: 'proj-remont',
      title: 'Ремонт',
      status: 'active',
      startDate: '2026-11-01',
      dueDate: '2027-02-01'
    },
    { ...meta, id: 'proj-study', title: 'Учёба', status: 'paused' }
  ],
  cards: [
    { ...meta, id: 'card-paint', projectId: 'proj-remont', title: 'Купить краску', column: 'todo', order: 0 },
    { ...meta, id: 'card-tile', projectId: 'proj-remont', title: 'Выбрать плитку', column: 'todo', order: 1 },
    { ...meta, id: 'card-plumber', projectId: 'proj-remont', title: 'Вызвать сантехника', column: 'doing', order: 0 },
    { ...meta, id: 'card-textbook', projectId: 'proj-study', title: 'Купить учебник', column: 'done', order: 0 }
  ]
};

let boardSeq = 0;
const runProjects = (actions) =>
  applyProjectActions(actions, boardState, {
    now: 500,
    newId: () => `made-${++boardSeq}`
  });

check(normalizeProjectAction({ type: 'project.create' }) === null, 'действия: проект без названия отбрасывается');
check(
  normalizeProjectAction({ type: 'project.create', title: 'Кухня', status: 'в работе' }).status === 'active',
  'действия: неизвестный статус становится активным'
);
check(
  normalizeProjectAction({ type: 'card.create', title: 'Плитка' }) === null,
  'действия: карточка без проекта отбрасывается'
);
check(
  normalizeProjectAction({ type: 'card.create', projectId: 'proj-remont', title: 'Плитка', column: 'later' }).column === 'todo',
  'действия: незнакомая колонка карточки становится «Надо»'
);
check(
  normalizeProjectAction({ type: 'card.move', id: 'card-paint', column: 'когда-нибудь' }) === null,
  'действия: card.move без известной колонки отбрасывается'
);
check(normalizeProjectAction({ type: 'card.done', id: 'card-paint' }).done === true, 'действия: card.done без флага отмечает выполненной');
check(normalizeProjectAction({ type: 'card.delete' }) === null, 'действия: удаление без id отбрасывается');
check(normalizeProjectAction({ type: 'project.update', id: 'proj-remont' }) === null, 'действия: пустая правка проекта отбрасывается');
check(
  normalizeProjectAction({ type: 'project.update', id: 'proj-remont', dueDate: '' }).dueDate === '',
  'действия: пустой срок снимает дату'
);
check(
  normalizeProjectAction({ type: 'project.update', id: 'proj-remont', dueDate: '2026-02-30' }) === null,
  'действия: несуществующий срок — отказ'
);
check(
  normalizeProjectAction({ type: 'project.update', id: 'proj-remont', startDate: '' }).startDate === '',
  'действия: пустое начало снимает дату'
);
check(
  normalizeProjectAction({ type: 'project.update', id: 'proj-remont', startDate: '2026-02-30' }) === null,
  'действия: несуществующее начало — отказ'
);
check(
  normalizeProjectAction({ type: 'project.create', title: 'Дача', startDate: '2027-01-10' }).startDate ===
    '2027-01-10',
  'действия: начало проекта читается из ответа модели'
);
check(normalizeProjectAction({ type: 'project.archive', id: 'proj-remont' }) === null, 'действия: неизвестный тип отбрасывается');

const createdProject = runProjects([
  { type: 'project.create', title: 'Дача', goal: 'Теплица', startDate: '2027-03-01', dueDate: '2027-05-01' }
]);
const createdProjectRow = createdProject.changes.projects.put[0];
check(
  createdProject.applied.length === 1 && createdProjectRow.title === 'Дача' && createdProjectRow.goal === 'Теплица',
  'действия: созданный проект получает название и цель'
);
check(
  createdProjectRow.dueDate === '2027-05-01' && createdProjectRow.dirty === 1,
  'действия: срок проекта сохранён, строка помечена dirty'
);
check(createdProjectRow.startDate === '2027-03-01', 'действия: начало проекта сохранено');
check(createdProject.undo.projects.remove[0] === createdProjectRow.id, 'действия: откат удаляет созданный проект');

const createdCard = runProjects([
  { type: 'card.create', projectId: 'proj-remont', title: 'Заказать дверь', column: 'doing' }
]);
const createdCardRow = createdCard.changes.cards.put[0];
check(
  createdCard.applied.length === 1 && createdCardRow.column === 'doing' && createdCardRow.order === 1,
  'действия: новая карточка встаёт в конец выбранной колонки'
);
check(createdCardRow.projectId === 'proj-remont' && createdCardRow.dirty === 1, 'действия: карточка привязана к проекту');
check(
  runProjects([{ type: 'card.create', projectId: 'proj-nope', title: 'Карточка' }]).skipped.length === 1,
  'действия: карточка в неизвестный проект — пропуск с причиной'
);
check(
  runProjects([{ type: 'card.create', projectId: 'proj-nope', title: 'Карточка' }]).changes.cards.put.length === 0,
  'действия: в неизвестный проект карточка не создаётся'
);

const moved = runProjects([{ type: 'card.move', id: 'card-paint', column: 'doing' }]);
const movedRow = moved.changes.cards.put.find((card) => card.id === 'card-paint');
check(
  moved.applied[0].column === 'doing' && movedRow.column === 'doing' && movedRow.order === 1,
  'действия: card.move переносит карточку в конец колонки'
);
check(moved.changes.cards.put.length === 1, 'действия: перенос не переписывает карточки, которые уже на месте');

const finished = runProjects([{ type: 'card.done', id: 'card-paint' }]);
check(
  finished.changes.cards.put.find((card) => card.id === 'card-paint').column === 'done',
  'действия: card.done отправляет карточку в «Готово»'
);
check(
  finished.undo.cards.put.some((card) => card.id === 'card-paint' && card.column === 'todo'),
  'действия: откат возвращает карточку в исходную колонку'
);

const backToWork = runProjects([{ type: 'card.done', id: 'card-textbook', done: false }]);
check(
  backToWork.changes.cards.put.find((card) => card.id === 'card-textbook').column === 'doing',
  'действия: снятая отметка возвращает карточку в работу'
);
check(
  runProjects([{ type: 'card.done', id: 'card-paint', done: false }]).skipped.length === 1,
  'действия: у карточки не из «Готово» снимать отметку нечего'
);

const renamed = runProjects([
  { type: 'card.update', id: 'card-tile', title: 'Выбрать плитку в ванную', dueDate: '2026-12-10' }
]);
const renamedRow = renamed.changes.cards.put.find((card) => card.id === 'card-tile');
check(
  renamedRow.title === 'Выбрать плитку в ванную' && renamedRow.dueDate === '2026-12-10',
  'действия: card.update меняет название и срок'
);
check(
  renamed.undo.cards.put.find((card) => card.id === 'card-tile').title === 'Выбрать плитку',
  'действия: откат возвращает прежнее название'
);

const patched = runProjects([{ type: 'project.update', id: 'proj-study', status: 'active', notes: 'Сессия' }]);
const patchedRow = patched.changes.projects.put.find((row) => row.id === 'proj-study');
check(
  patchedRow.status === 'active' && patchedRow.notes === 'Сессия' && patchedRow.title === 'Учёба',
  'действия: project.update меняет только переданные поля'
);
check(
  patched.undo.projects.put.find((row) => row.id === 'proj-study').status === 'paused',
  'действия: откат возвращает прежний статус проекта'
);
check(
  runProjects([{ type: 'project.update', id: 'proj-nope', status: 'paused' }]).skipped.length === 1,
  'действия: неизвестный проект — пропуск с причиной'
);

const rescheduled = runProjects([
  { type: 'project.update', id: 'proj-remont', startDate: '2026-12-01' }
]);
check(
  rescheduled.changes.projects.put.find((row) => row.id === 'proj-remont').startDate === '2026-12-01',
  'действия: project.update переносит начало проекта'
);

const removed = runProjects([{ type: 'card.delete', id: 'card-plumber' }]);
check(
  removed.changes.cards.remove[0] === 'card-plumber' && removed.applied[0].kind === 'delete',
  'действия: card.delete убирает карточку'
);
check(
  removed.undo.cards.put.some((card) => card.id === 'card-plumber') &&
    removed.undo.cards.restore.includes('card-plumber'),
  'действия: откат удаления возвращает карточку и снимает надгробие'
);
check(runProjects([{ type: 'card.delete', id: 'card-nope' }]).skipped.length === 1, 'действия: неизвестная карточка — пропуск');

const tooMany = runProjects(
  Array.from({ length: 6 }, (_, index) => ({ type: 'card.create', projectId: 'proj-remont', title: `Дело ${index}` }))
);
check(tooMany.applied.length === 4 && tooMany.skipped.length === 1, 'действия: не больше четырёх действий с проектами');

/* ---------- подписи, инструмент и промпт ---------- */

const createLabel = describeProjectActions(
  [{ type: 'project.create', title: 'Дача', startDate: '2027-03-01', dueDate: '2027-05-01' }],
  boardState
)[0];
check(
  createLabel.includes('Дача') && createLabel.includes('01.05.2027') && createLabel.includes('01.03.2027'),
  'действия: подпись создания проекта называет начало и срок'
);

const cardLabel = describeProjectActions(
  [{ type: 'card.create', projectId: 'proj-remont', title: 'Заказать дверь', column: 'doing' }],
  boardState
)[0];
check(
  cardLabel.includes('Заказать дверь') && cardLabel.includes('В работе') && cardLabel.includes('Ремонт'),
  'действия: подпись карточки называет колонку и проект'
);
check(
  describeProjectActions([{ type: 'card.move', id: 'card-paint', column: 'done' }], boardState)[0].includes('Готово'),
  'действия: подпись переноса называет колонку'
);
check(
  describeProjectActions([{ type: 'card.done', id: 'card-textbook', done: false }], boardState)[0].includes('в работу'),
  'действия: подпись снятой отметки читается по-русски'
);

const projectTool = projectToolsApi.PROJECT_ACTIONS_TOOL.function;
check(projectTool.name === 'project_actions', 'действия: имя инструмента стабильно');
check(projectTool.parameters.properties.actions.maxItems === 4, 'действия: схема ограничивает четырьмя действиями');
check(projectTool.parameters.properties.actions.items.properties.type.enum.length === 7, 'действия: в схеме семь типов');
check(
  Boolean(projectTool.parameters.properties.actions.items.properties.startDate),
  'действия: схема знает начало проекта'
);

const promptBoards = promptsApi.buildProjectsPrompt({ projects: boardState.projects, cards: boardState.cards });
check(
  promptBoards.items.length === 2 && promptBoards.items[0].id === 'proj-remont',
  'промпт: активный проект выше проекта на паузе'
);
check(promptBoards.items[0].startDate === '2026-11-01', 'промпт: начало проекта передаётся модели');
check(
  promptBoards.items[0].cards.map((item) => `${item.column}:${item.title}`).join() ===
    'todo:Купить краску,todo:Выбрать плитку,doing:Вызвать сантехника',
  'промпт: карточки идут по колонкам, как на доске'
);
check(promptBoards.items[1].cards.length === 1 && promptBoards.items[1].cards[0].id === 'card-textbook', 'промпт: карточки не смешиваются между проектами');

const shortBoards = promptsApi.buildProjectsPrompt(
  { projects: boardState.projects, cards: boardState.cards },
  { maxProjects: 1, maxCards: 2 }
);
check(shortBoards.hiddenProjects === 1, 'промпт: лишние проекты скрываются с подписью');
check(shortBoards.items[0].hiddenCards > 0, 'промпт: лишние карточки скрываются с подписью');

const calendarCtx = promptsApi.buildPlannerContext([], new Date('2026-11-28T10:00:00'));
const boardsSystem = promptsApi.plannerAssistantSystem({ ...calendarCtx, projects: promptBoards });
check(boardsSystem.includes('project_actions'), 'промпт: инструмент проектов назван');
check(boardsSystem.includes('id: proj-remont') && boardsSystem.includes('id: card-paint'), 'промпт: id проектов и карточек');
check(boardsSystem.includes('Не больше 4 действий с проектами'), 'промпт: лимит действий с проектами');
check(boardsSystem.includes('«В работе»') && boardsSystem.includes('«Готово»'), 'промпт: названия колонок объяснены');
check(boardsSystem.includes('начало 01.11.2026'), 'промпт: начало проекта читается по-русски');
check(boardsSystem.includes('startDate'), 'промпт: правила называют поле начала проекта');
check(
  !promptsApi.plannerAssistantSystem(calendarCtx).includes('project_actions'),
  'промпт: без доски проектов не обещаем'
);

if (failures.length > 0) {
  console.error(`\nПровалено проверок: ${failures.length} из ${total}`);
  process.exit(1);
}
console.log(`\nВсе проверки проектов пройдены (${total}).`);
