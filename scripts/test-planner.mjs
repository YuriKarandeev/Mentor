/**
 * Проверки календаря и импорта: даты/время, действия помощника, промпт,
 * разбор копии «Ассистента» и архивные заметки
 * (src/lib/utils/planner.ts, api/planner-actions.ts, api/planner-tools.ts,
 * api/prompts.ts, utils/assistant-backup.ts).
 *
 * Чистые функции: без браузера, Dexie, сети и ключа API.
 * Запуск: npm run test:planner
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

const planner = await load('src/lib/utils/planner.ts');
const actions = await load('src/lib/api/planner-actions.ts');
const tools = await load('src/lib/api/planner-tools.ts');
const prompts = await load('src/lib/api/prompts.ts');

const {
  addDaysIso,
  compareEvents,
  eventTimeLabel,
  eventsByDay,
  formatDateHuman,
  isWithinDays,
  localDate,
  validDate,
  validTime
} = planner;

/* ---------- даты и время ---------- */

check(validDate('2026-11-27') === '2026-11-27', 'validDate принимает настоящую дату');
check(validDate('2026-02-30') === '', 'validDate не превращает 30 февраля в 2 марта');
check(validDate('2026-13-01') === '', 'validDate отвергает несуществующий месяц');
check(validDate('27.11.2026') === '', 'validDate не принимает русский формат');
check(validDate('') === '' && validDate(null) === '', 'validDate терпит пустые значения');

check(validTime('9:5') === '09:05', 'validTime дополняет «9:5» до «09:05»');
check(validTime('15:00:00') === '15:00', 'validTime отбрасывает секунды');
check(validTime('24:00') === '', 'validTime отвергает 24:00');
check(validTime('12:60') === '', 'validTime отвергает 60 минут');
check(validTime('') === '', 'validTime пустой строки — пустая строка');

check(addDaysIso('2026-11-30', 1) === '2026-12-01', 'addDaysIso переходит через границу месяца');
check(addDaysIso('2026-12-31', 1) === '2027-01-01', 'addDaysIso переходит через границу года');
check(addDaysIso('', 1) === '', 'addDaysIso не выдумывает дату из пустой строки');

const now = new Date(2026, 10, 27, 9, 15);
check(localDate(now) === '2026-11-27', 'localDate берёт локальный день, а не UTC');
check(formatDateHuman('2026-11-27', now) === 'Сегодня', 'formatDateHuman: сегодня');
check(formatDateHuman('2026-11-28', now) === 'Завтра', 'formatDateHuman: завтра');
check(formatDateHuman('2026-11-26', now) === 'Вчера', 'formatDateHuman: вчера');
check(formatDateHuman('2026-12-01', now) === 'вт, 1 декабря', 'formatDateHuman: далёкая дата с днём недели');
check(formatDateHuman('2026-02-30', now) === '', 'formatDateHuman не подписывает несуществующий день');

check(isWithinDays('2026-11-27', 14, now), 'isWithinDays включает сегодня');
check(isWithinDays('2026-12-11', 14, now), 'isWithinDays включает последний день окна');
check(!isWithinDays('2026-12-12', 14, now), 'isWithinDays отсекает день за окном');
check(!isWithinDays('2026-11-26', 14, now), 'isWithinDays отсекает вчера');

/* ---------- сортировка и группировка ---------- */

const ev = (id, title, date, time = '', allDay = false, endTime = '') => ({
  id,
  title,
  date,
  time,
  endTime,
  allDay,
  notes: '',
  createdAt: 1,
  updatedAt: 1,
  dirty: 1
});

check(eventTimeLabel(ev('a', 'x', '2026-11-27')) === 'весь день', 'eventTimeLabel: без времени — весь день');
check(eventTimeLabel(ev('a', 'x', '2026-11-27', '10:00', false, '11:30')) === '10:00–11:30', 'eventTimeLabel: интервал');
check(eventTimeLabel(ev('a', 'x', '2026-11-27', '10:00', false, '09:00')) === '10:00', 'eventTimeLabel: конец раньше начала не показывается');

const unordered = [
  ev('c', 'Вечер', '2026-11-28', '18:00'),
  ev('a', 'Утро', '2026-11-27', '09:00'),
  ev('b', 'Весь день', '2026-11-27', '', true)
];
check(compareEvents(unordered[1], unordered[0]) < 0, 'compareEvents: ранняя дата идёт первой');
check(compareEvents(unordered[2], unordered[1]) < 0, 'compareEvents: «весь день» идёт перед временем');

const groups = eventsByDay(unordered);
check(groups.length === 2, 'eventsByDay собирает два дня');
check(groups[0].date === '2026-11-27' && groups[0].items.length === 2, 'в первом дне два события');
check(groups[0].items[0].id === 'b', 'событие «весь день» стоит первым');
check(groups[1].items[0].id === 'c', 'следующий день на своём месте');

/* ---------- разбор действий ---------- */

const { applyPlannerActions, describePlannerActions, normalizeEventAction } = actions;

const createdAction = normalizeEventAction({
  type: 'event.create',
  title: '  Созвон  ',
  date: '2026-11-27',
  time: ''
});
check(createdAction && createdAction.title === 'Созвон', 'название очищается от лишних пробелов');
check(createdAction && createdAction.allDay === true && createdAction.time === '', 'без времени событие становится «на весь день»');
check(normalizeEventAction({ type: 'event.create', title: 'Без даты' }) === null, 'событие без даты не создаётся');
check(normalizeEventAction({ type: 'event.create', title: '   ', date: '2026-11-27' }) === null, 'событие без названия не создаётся');
check(normalizeEventAction({ type: 'event.create', title: 'x', date: '2026-02-30' }) === null, 'событие с 30 февраля не создаётся');

const withEnd = normalizeEventAction({
  type: 'event.create',
  title: 'Встреча',
  date: '2026-11-27',
  time: '15:00',
  endTime: '14:00'
});
check(withEnd && withEnd.endTime === '', 'окончание раньше начала отбрасывается');
check(normalizeEventAction({ type: 'event.update', id: 'e1' }) === null, 'пустая правка не применяется');
check(normalizeEventAction({ type: 'event.update', id: 'e1', date: '2026-02-30' }) === null, 'битая дата в правке отбрасывается');
check(normalizeEventAction({ type: 'event.delete' }) === null, 'удаление без id отбрасывается');
check(normalizeEventAction({ type: 'project.create', title: 'x' }) === null, 'действия других сущностей не поддерживаются');

/* ---------- применение к списку ---------- */

const base = [ev('e1', 'Старое', '2026-11-27', '10:00'), ev('e2', 'Удалить', '2026-11-28', '12:00')];
let seq = 0;
const result = applyPlannerActions(
  [
    { type: 'event.create', title: 'Новое', date: '2026-11-29', time: '18:30' },
    { type: 'event.update', id: 'e1', time: '11:00' },
    { type: 'event.delete', id: 'e2' },
    { type: 'event.delete', id: 'e404' },
    { type: 'event.create', title: 'Мусор' }
  ],
  base,
  { now: 1000, newId: () => `new_${++seq}` }
);

check(result.changes.events.put.length === 2, 'create и update попадают в put');
check(
  result.changes.events.remove.length === 1 && result.changes.events.remove[0] === 'e2',
  'delete попадает в remove'
);
check(result.applied.length === 3, 'применено три действия');
check(result.skipped.length === 2, 'два действия пропущены с причинами');

const madeRow = result.changes.events.put.find((row) => row.id === 'new_1');
check(
  Boolean(madeRow && madeRow.date === '2026-11-29' && madeRow.time === '18:30' && madeRow.dirty === 1),
  'новое событие получает id, время и dirty'
);
check(Boolean(madeRow && madeRow.createdAt === 1000 && madeRow.updatedAt === 1000), 'метки времени берутся из now');

const editedRow = result.changes.events.put.find((row) => row.id === 'e1');
check(Boolean(editedRow && editedRow.time === '11:00' && editedRow.title === 'Старое'), 'правка меняет только переданное поле');
check(Boolean(editedRow && editedRow.updatedAt === 1000 && editedRow.createdAt === 1), 'у правки обновляется только updatedAt');

check(result.undo.events.remove.length === 1 && result.undo.events.remove[0] === 'new_1', 'отмена удаляет созданные события');
check(result.undo.events.put.some((row) => row.id === 'e1' && row.time === '10:00'), 'отмена возвращает прежнюю версию правки');
check(result.undo.events.put.some((row) => row.id === 'e2'), 'отмена возвращает удалённое событие');
check(
  Array.isArray(result.undo.events.restore) && result.undo.events.restore.includes('e2'),
  'отмена снимает надгробие удалённого события'
);
check(base[0].time === '10:00' && base.length === 2, 'исходный массив не меняется');

const many = Array.from({ length: 10 }, (_, i) => ({
  type: 'event.create',
  title: `Событие ${i}`,
  date: '2026-11-29'
}));
const limited = applyPlannerActions(many, [], { now: 5, newId: () => `x${++seq}` });
check(limited.applied.length === 8, 'за ответ применяется не больше 8 действий');
check(
  limited.skipped.some((reason) => reason.includes('Слишком много действий')),
  'лишние действия объяснены'
);

const labels = describePlannerActions(
  [
    { type: 'event.create', title: 'Созвон', date: '2026-11-27', time: '10:00' },
    { type: 'event.delete', id: 'e1' },
    { type: 'nonsense' }
  ],
  base
);
check(labels[0] === 'Добавить событие «Созвон» на 27.11.2026 в 10:00', 'подпись создания содержит дату и время');
check(labels[1] === 'Удалить событие «Старое»', 'подпись удаления берёт название из списка');
check(labels[2].includes('пропущено'), 'мусор подписывается как пропущенный');

/* ---------- импорт из «Ассистента» ---------- */

const backup = await load('src/lib/utils/assistant-backup.ts');

const exported = backup.parseAssistantBackup({
  app: 'planer',
  schema: 3,
  state: {
    events: [
      { id: 'a1', title: 'Занятие', date: '2026-11-27', time: '18:00', endTime: '19:00', notes: 'глава 3' },
      { id: 'a2', title: 'Весь день', date: '2026-11-28', time: '', allDay: true, createdAt: 700 },
      { id: 'a3', title: 'Без даты' },
      'мусор',
      { id: 'a4', title: '   ', date: '2026-11-29' }
    ]
  }
});
check(exported.source === 'planer', 'импорт: источник берётся из поля app');
check(exported.events.length === 2, 'импорт: события без даты и названия отброшены');
check(exported.invalid === 3, 'импорт: мусор посчитан отдельно');
check(
  exported.events[0].date === '2026-11-27' && exported.events[0].time === '18:00' && exported.events[0].endTime === '19:00',
  'импорт: дата, время и окончание сохраняются'
);
check(exported.events[1].allDay && exported.events[1].time === '', 'импорт: событие на весь день');
check(exported.events[1].createdAt === 700, 'импорт: исходный createdAt сохраняется');

const bare = backup.parseAssistantBackup({ events: [{ title: 'x', date: '2026-11-27' }] });
check(bare.source === 'assistant' && bare.events.length === 1, 'импорт: принимается «голое» состояние');

const badEnd = backup.parseAssistantBackup({
  events: [{ title: 'x', date: '2026-11-27', time: '10:00', endTime: '09:00' }]
});
check(badEnd.events[0].endTime === '', 'импорт: окончание раньше начала отбрасывается');

let threwNoEvents = false;
try {
  backup.parseAssistantBackup({ app: 'planer', state: { tasks: [] } });
} catch {
  threwNoEvents = true;
}
check(!threwNoEvents, 'импорт: копия без календаря принимается');

let threwNoSection = false;
try {
  backup.parseAssistantBackup({ app: 'planer', state: { rev: 3, activeHobby: 'dj' } });
} catch {
  threwNoSection = true;
}
check(threwNoSection, 'импорт: файл без событий, дел и проектов отвергается');

let threwNotObject = false;
try {
  backup.parseAssistantBackup('строка');
} catch {
  threwNotObject = true;
}
check(threwNotObject, 'импорт: не-объект отвергается с ошибкой');

/* ---------- импорт дел, проектов и карточек ---------- */

const planned = backup.planAssistantImport(
  backup.parseAssistantBackup({
    app: 'planer',
    state: {
      tasks: [
        { id: 't1', title: 'Полить цветы', deadline: '2026-12-01', done: true, hobby: 'дом' },
        { id: 't2', title: 'Без срока', deadline: null },
        { id: 't3', title: '   ' },
        { id: 't4', title: 'Купить лампу', deadline: '2026-12-05' }
      ],
      projects: [
        {
          id: 'p1',
          title: 'Ремонт',
          column: 'progress',
          subtasks: [
            {
              id: 's1',
              title: 'Стены',
              column: 'done',
              deadline: '2026-11-20',
              subtasks: [{ id: 's2', title: 'Шпаклёвка', column: 'progress' }]
            },
            { id: 's3', title: 'Плитка', column: 'planned' }
          ]
        },
        { id: 'p2', title: 'Отпуск', column: 'idea', subtasks: [] },
        { id: 'p3', title: 'Старое', column: 'done' },
        { id: 'p4', title: '  ', column: 'idea' }
      ],
      kanbanCards: [
        { id: 'k1', title: 'Зеркало дела', column: 'planned', taskId: 't4' },
        { id: 'k2', title: 'Идея для блога', column: 'idea' }
      ]
    }
  }),
  { today: '2026-11-28' }
);

check(planned.tasks.length === 2, 'план: дела со сроком остаются делами');
check(planned.backlog.length === 1, 'план: дело без срока попадает в backlog');
check(planned.skipped.tasksWithoutDate === 0, 'план: в режиме backlog дело без срока не считается пропущенным');
check(
  planned.tasks[0].onceDate === '2026-12-01' && planned.tasks[0].doneDate === '2026-12-01',
  'план: срок становится датой, «сделано» отмечается на сроке'
);
check(planned.tasks[0].notes === 'Увлечение: дом', 'план: увлечение уходит в заметки');
check(planned.tasks[0].key === '2026-12-01|полить цветы', 'план: у дела есть ключ дедупликации');
check(planned.invalid === 2, 'план: мусор в делах и проектах посчитан');

const remodel = planned.projects.find((project) => project.title === 'Ремонт');
check(Boolean(remodel) && remodel.status === 'active', 'план: «в работе» — активный проект');
check(
  planned.projects.find((project) => project.title === 'Отпуск')?.status === 'paused',
  'план: идея становится проектом на паузе'
);
check(
  planned.projects.find((project) => project.title === 'Старое')?.status === 'done',
  'план: колонка «готово» — завершённый проект'
);
check(remodel.cards.length === 3, 'план: вложенные подзадачи разворачиваются в карточки');
check(
  remodel.cards.map((card) => card.column).join(',') === 'done,doing,todo',
  'план: колонки подзадач переносятся по порядку'
);
check(
  remodel.cards[0].dueDate === '2026-11-20' && remodel.cards[1].notes === 'Внутри «Стены»',
  'план: срок подзадачи сохраняется, вложенность остаётся в заметке'
);

check(planned.skipped.mirroredCards === 1, 'план: карточка-зеркало дела пропускается');
const service = planned.projects.find((project) => project.title === backup.FREE_CARDS_PROJECT);
check(Boolean(service) && service.cards.length === 1, 'план: свободные карточки идут в служебный проект');
check(service.cards[0].column === 'todo', 'план: «идея» и «план» схлопываются в «Надо»');

const backlogCard = planned.projects
  .find((project) => project.title === backup.NO_DATE_PROJECT)
  ?.cards.find((card) => card.title === 'Без срока');
check(Boolean(backlogCard) && backlogCard.column === 'todo', 'план: backlog становится карточкой «Надо»');
check(
  planned.tasks[0].legacyId.startsWith('legacy-planer-task-') &&
    planned.projects[0].legacyId.startsWith('legacy-planer-project-') &&
    remodel.cards[0].legacyId.startsWith('legacy-planer-card-'),
  'план: у записей детерминированные legacy-id'
);
const plannedAgain = backup.planAssistantImport(
  backup.parseAssistantBackup({
    app: 'planer',
    state: {
      tasks: [{ id: 't1', title: 'Полить цветы', deadline: '2026-12-01' }],
      projects: [{ id: 'p1', title: 'Ремонт', subtasks: [{ id: 's1', title: 'Стены' }] }]
    }
  }),
  { today: '2026-11-28' }
);
check(
  plannedAgain.tasks[0].legacyId === planned.tasks[0].legacyId &&
    plannedAgain.projects[0].cards[0].legacyId === remodel.cards[0].legacyId,
  'план: повторный разбор даёт те же id'
);

const isoEvent = backup.parseAssistantBackup({
  events: [
    {
      id: 'iso',
      title: 'ISO',
      date: '2026-11-27',
      createdAt: '2026-11-27T10:30:00.000Z'
    }
  ]
});
check(
  isoEvent.events[0].createdAt === Date.parse('2026-11-27T10:30:00.000Z'),
  'импорт: ISO-строка createdAt не теряется'
);

const doneSubtask = backup.planAssistantImport(
  backup.parseAssistantBackup({
    state: {
      projects: [
        { id: 'p', title: 'Готовое', subtasks: [{ id: 's', title: 'Сделано', column: 'planned', done: true }] }
      ]
    }
  })
);
check(doneSubtask.projects[0].cards[0].column === 'done', 'план: флаг done подзадачи важнее колонки');

const skipNoDate = backup.planAssistantImport(
  backup.parseAssistantBackup({ state: { tasks: [{ id: 'nd', title: 'Без срока' }] } }),
  { tasksWithoutDate: 'skip' }
);
check(
  skipNoDate.tasks.length === 0 &&
    skipNoDate.backlog.length === 0 &&
    skipNoDate.skipped.tasksWithoutDate === 1,
  'план: режим skip оставляет дело без срока только в отчёте'
);

const tombstoned = backup.planAssistantImport(
  backup.parseAssistantBackup({
    state: {
      events: [{ id: 'e1', title: 'Удалено', date: '2026-11-27' }],
      tasks: [
        { id: 't1', title: 'Удалено', deadline: '2026-11-27' },
        { id: 't2', title: 'Живое', deadline: '2026-11-28' }
      ],
      projects: [
        { id: 'p1', title: 'Удалено', subtasks: [] },
        {
          id: 'p2',
          title: 'Живое',
          subtasks: [
            { id: 's1', title: 'Удалено', column: 'planned' },
            { id: 's2', title: 'Осталось', column: 'planned' }
          ]
        }
      ],
      kanbanCards: [{ id: 'k1', title: 'Удалено', column: 'idea' }],
      tombstones: {
        events: { e1: '2026-11-27T10:00:00.000Z' },
        tasks: { t1: '2026-11-27T10:00:00.000Z' },
        projects: { p1: '2026-11-27T10:00:00.000Z' },
        kanbanCards: { k1: '2026-11-27T10:00:00.000Z' },
        'projects/p2/subtasks': { s1: '2026-11-27T10:00:00.000Z' }
      }
    }
  })
);
check(
  tombstoned.events.length === 0 &&
    tombstoned.tasks.length === 1 &&
    tombstoned.projects.length === 1 &&
    tombstoned.projects[0].cards.length === 1,
  'импорт: надгробия старого приложения не воскрешают записи'
);
check(tombstoned.skipped.tombstones === 5, 'импорт: надгробия посчитаны в отчёте');

const orphan = backup.planAssistantImport(
  backup.parseAssistantBackup({
    state: {
      kanbanCards: [{ id: 'k2', title: 'Осиротевшее зеркало', column: 'planned', taskId: 'missing' }]
    }
  })
);
const orphanProject = orphan.projects.find((project) => project.title === backup.FREE_CARDS_PROJECT);
check(
  Boolean(orphanProject) &&
    orphanProject.cards.length === 1 &&
    orphanProject.cards[0].notes.includes('Дело-зеркало не найдено') &&
    orphan.skipped.orphanMirrors === 1,
  'план: зеркало удалённого дела сохраняется как карточка'
);

const mixed = backup.planAssistantImport(
  backup.parseAssistantBackup({
    state: {
      events: [{ id: 'e', title: 'Событие', date: '2026-11-27', notes: 'x'.repeat(500) }],
      health: { '2026-11-27': {} },
      meds: [{ id: 'm' }],
      works: [{ id: 'w' }],
      programs: [{ id: 'pr' }],
      messages: [{ id: 'msg' }]
    }
  })
);
check(mixed.truncated === 1, 'план: обрезанные поля посчитаны');
check(
  mixed.warnings.some((warning) => warning.includes('здоровье')) &&
    mixed.sourceCounts.healthDays === 1 &&
    mixed.unsupported.messages === 1,
  'план: дополнительные разделы видны в отчёте'
);

/* ---------- работы, программы, чат и здоровье ---------- */

const extras = backup.planAssistantImport(
  backup.parseAssistantBackup({
    app: 'planer',
    state: {
      works: [
        { id: 'w1', title: 'Сет', date: '2026-10-01', url: 'https://example.com/set' },
        { id: 'w2', title: 'Удалённая', date: '2026-10-02' },
        { id: 'w3', title: '   ', date: '2026-10-03' }
      ],
      programs: [
        {
          id: 'pr1',
          title: 'Курс',
          url: 'https://example.com/course',
          done: false,
          createdAt: '2026-01-01T00:00:00.000Z'
        },
        { id: 'pr2', title: 'Старый курс', done: true },
        { id: 'pr3', title: '   ' }
      ],
      messages: [
        { id: 'm1', role: 'user', text: 'Привет\nМир', at: '2026-10-01T10:00:00.000Z' },
        {
          id: 'm2',
          role: 'assistant',
          text: 'Готово',
          at: '2026-10-01T10:05:00.000Z',
          aiLines: ['Создано событие'],
          aiStatus: 'applied'
        },
        { id: 'm3', role: 'user', text: 'Позже', at: '2026-10-01T20:00:00.000Z' }
      ],
      health: {
        '2026-10-01': {
          state: 'ok',
          meds: { morning: true, day: false, evening: true, night: false },
          updatedAt: '2026-10-01T20:00:00.000Z'
        },
        '2026-10-02': { state: 'down', medMorning: true, medEvening: false }
      },
      meds: [
        { id: 'med1', name: 'Аспирин', doseMg: 100, slot: 'morning', active: true },
        { id: 'med2', name: 'Магний', doseMg: '200', slot: 'evening', active: false }
      ],
      tombstones: {
        works: { w2: '2026-10-02T10:00:00.000Z' },
        programs: { pr2: '2026-10-02T10:00:00.000Z' },
        messages: { m3: '2026-10-01T20:00:00.000Z' }
      }
    }
  }),
  { health: 'archive' }
);

const workNotes = extras.notes.filter((note) => note.kind === 'work');
const chatNotes = extras.notes.filter((note) => note.kind === 'chat');
const healthNotes = extras.notes.filter((note) => note.kind === 'health');
check(
  workNotes.length === 1 && workNotes[0].title === 'Сет' && workNotes[0].tags.includes('работа'),
  'план: работы становятся архивными заметками'
);
check(
  workNotes[0].citations[0]?.url === 'https://example.com/set',
  'план: ссылка работы сохраняется в цитате'
);
check(
  extras.programs.length === 1 &&
    extras.programs[0].title === 'Курс' &&
    extras.programs[0].status === 'active' &&
    extras.programs[0].kind === 'program',
  'план: программы становятся отдельными проектами'
);
check(
  chatNotes.length === 1 &&
    chatNotes[0].md.includes('Привет\nМир') &&
    chatNotes[0].md.includes('Предложенные изменения (применены)'),
  'план: чат архивируется с переводами строк и статусом действий'
);
check(
  healthNotes.length === 1 &&
    healthNotes[0].md.includes('Аспирин') &&
    healthNotes[0].md.includes('Норма') &&
    healthNotes[0].md.includes('✓'),
  'план: здоровье и лекарства сохраняются одной таблицей'
);
const healthModule = backup.planAssistantImport(
  backup.parseAssistantBackup({
    app: 'planer',
    state: {
      health: {
        '2026-10-01': {
          state: 'ok',
          meds: { morning: true, day: false, evening: true, night: false }
        },
        '2026-10-02': { state: 'down', medMorning: true, medEvening: false }
      },
      meds: [
        { id: 'med1', name: 'Аспирин', doseMg: 100, slot: 'morning', active: true },
        { id: 'med2', name: 'Магний', doseMg: '200', slot: 'evening', active: false }
      ]
    }
  }),
  { health: 'module' }
);
check(
  healthModule.healthDays.length === 2 &&
    healthModule.healthDays[0].date === '2026-10-01' &&
    healthModule.healthDays[0].state === 'ok' &&
    healthModule.healthDays[0].meds.evening === true &&
    healthModule.healthDays[1].meds.morning === true,
  'план: здоровье становится днями раздела, старые флаги читаются'
);
check(
  healthModule.healthMeds.length === 2 &&
    healthModule.healthMeds[0].legacyId.startsWith('legacy-') &&
    healthModule.notes.filter((note) => note.kind === 'health').length === 0,
  'план: лекарства получают legacy-id и не дублируются архивной заметкой'
);
const healthModuleAgain = backup.planAssistantImport(
  backup.parseAssistantBackup({
    app: 'planer',
    state: {
      health: { '2026-10-01': { state: 'ok' } },
      meds: [{ id: 'med1', name: 'Аспирин', slot: 'morning' }]
    }
  }),
  { health: 'module' }
);
check(
  healthModuleAgain.healthMeds[0].legacyId === healthModule.healthMeds[0].legacyId,
  'план: legacy-id лекарства одинаковы при повторном импорте'
);

check(
  extras.skipped.tombstones === 3 &&
    extras.invalid === 2 &&
    extras.sourceCounts.works === 3 &&
    extras.sourceCounts.programs === 3 &&
    extras.sourceCounts.messages === 3,
  'план: надгробия и мусор в дополнительных разделах посчитаны'
);

const extrasAgain = backup.planAssistantImport(
  backup.parseAssistantBackup({
    app: 'planer',
    state: {
      works: [{ id: 'w1', title: 'Сет', date: '2026-10-01', url: 'https://example.com/set' }],
      programs: [{ id: 'pr1', title: 'Курс' }],
      messages: [{ id: 'm1', role: 'user', text: 'Привет\nМир', at: '2026-10-01T10:00:00.000Z' }]
    }
  })
);
check(
  extrasAgain.notes.find((note) => note.kind === 'work')?.legacyId === workNotes[0].legacyId &&
    extrasAgain.programs[0].legacyId === extras.programs[0].legacyId &&
    extrasAgain.notes.find((note) => note.kind === 'chat')?.legacyId === chatNotes[0].legacyId,
  'план: у архивных заметок и программ детерминированные id'
);

const skippedExtras = backup.planAssistantImport(
  backup.parseAssistantBackup({
    state: {
      works: [{ id: 'w1', title: 'Сет', date: '2026-10-01' }],
      programs: [{ id: 'pr1', title: 'Курс' }],
      messages: [{ id: 'm1', role: 'user', text: 'Привет', at: '2026-10-01T10:00:00.000Z' }],
      health: { '2026-10-01': { state: 'ok' } }
    }
  }),
  { works: 'skip', programs: 'skip', messages: 'skip', health: 'skip' }
);
check(
  skippedExtras.notes.length === 0 &&
    skippedExtras.programs.length === 0 &&
    skippedExtras.warnings.some((warning) => warning.includes('Работы не перенесены')) &&
    skippedExtras.warnings.some((warning) => warning.includes('Программы не перенесены')) &&
    skippedExtras.warnings.some((warning) => warning.includes('Чат не перенесён')),
  'план: опции skip оставляют дополнительные разделы только в отчёте'
);
check(backup.safeUrl('javascript:alert(1)') === '', 'импорт: опасные ссылки отбрасываются');
check(backup.safeUrl('https://example.com/x') === 'https://example.com/x', 'импорт: http(s)-ссылки сохраняются');

const deep = [];
let branch = deep;
for (let depth = 0; depth < 8; depth += 1) {
  const next = { title: `Уровень ${depth}`, column: 'idea', subtasks: [] };
  branch.push(next);
  branch = next.subtasks;
}
const deepPlan = backup.planAssistantImport(
  backup.parseAssistantBackup({ state: { projects: [{ title: 'Глубокий', subtasks: deep }] } })
);
check(deepPlan.projects[0].cards.length === 8, 'план: все восемь уровней подзадач сохраняются');
check(deepPlan.invalid === 0, 'план: глубокая вложенность не считается мусором');

/* ---------- инструмент модели ---------- */

const good = tools.parsePlannerArgs(
  JSON.stringify({ reply: 'Готово', actions: [{ type: 'event.delete', id: 'e1' }] })
);
check(good.ok && good.value.reply === 'Готово' && good.value.actions.length === 1, 'parsePlannerArgs читает ответ инструмента');
check(!tools.parsePlannerArgs('{').ok, 'parsePlannerArgs отвергает битый JSON');
check(!tools.parsePlannerArgs(JSON.stringify({ reply: '   ' })).ok, 'пустой ответ без действий — ошибка');
const noActions = tools.parsePlannerArgs(JSON.stringify({ reply: 'Какой день?' }));
check(noActions.ok && noActions.value.actions.length === 0, 'ответ без действий допустим');
check(tools.PLANNER_ACTIONS_TOOL.function.name === 'planner_actions', 'имя инструмента стабильно');
check(
  tools.PLANNER_ACTIONS_TOOL.function.parameters.properties.actions.maxItems === 8,
  'схема инструмента ограничивает ответ восемью действиями'
);

/* ---------- контекст и промпт ---------- */

const ctxEvents = [
  ev('e1', 'Сегодня', '2026-11-27', '10:00'),
  ev('e2', 'Позже', '2026-12-05', '09:00'),
  ev('e3', 'Далеко', '2027-01-10', '09:00'),
  ev('e4', 'Вчера', '2026-11-26', '09:00')
];
const ctx = prompts.buildPlannerContext(ctxEvents, now, { days: 14, maxEvents: 20 });
check(ctx.today === '2026-11-27' && ctx.weekday === 'пятница', 'контекст: сегодня и день недели');
check(ctx.horizon === '2026-12-11', 'контекст: окно 14 дней');
check(ctx.events.length === 2, 'контекст: вчера и далёкое будущее отсечены');
check(ctx.events[0].id === 'e1' && ctx.events[1].id === 'e2', 'контекст: события отсортированы по дате');
const ctxLimited = prompts.buildPlannerContext(ctxEvents, now, { days: 14, maxEvents: 1 });
check(ctxLimited.events.length === 1 && ctxLimited.hidden === 1, 'контекст: лимит и счётчик скрытых');

const system = prompts.plannerAssistantSystem(ctx);
check(system.includes('2026-11-27') && system.includes('пятница'), 'промпт: дата и день недели');
check(system.includes('id: e1') && system.includes('id: e2'), 'промпт: id событий для правок');
check(system.includes('planner_actions'), 'промпт: имя инструмента');
check(system.includes('Выдуманные даты запрещены'), 'промпт: запрет придумывать даты');
check(system.includes('Не больше 8 действий'), 'промпт: лимит действий');
check(!system.includes('2027-01-10'), 'промпт не показывает события за окном');
check(!system.includes('project.create'), 'промпт не обещает действия с проектами');

if (failures.length > 0) {
  console.error(`\nПровалено проверок: ${failures.length} из ${total}`);
  process.exit(1);
}
console.log(`\nВсе проверки календаря пройдены (${total}).`);

