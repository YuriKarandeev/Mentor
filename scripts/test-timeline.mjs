/**
 * Проверки диаграммы Ганта: календарная арифметика, месяцы горизонта,
 * разворот повторов дел, дорожки, наложения, «Без даты», последовательность
 * проектов и сборка модели (src/lib/utils/timeline.ts).
 *
 * Чистые функции: без браузера, Dexie, сети и ключа API.
 * Запуск: npm run test:timeline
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

const timeline = await load('src/lib/utils/timeline.ts');
const projectUtil = await load('src/lib/utils/projects.ts');
const planner = await load('src/lib/utils/planner.ts');

const {
  assignLanes,
  buildTimeline,
  daysBetween,
  expandTask,
  findOverlaps,
  horizonRange,
  lastDayOfMonth,
  monthLabel,
  monthShift,
  monthSpans,
  shiftIso,
  weekdayOf
} = timeline;
const { projectSpan, spanLabel } = projectUtil;

/* ---------- календарная арифметика ---------- */

check(daysBetween('2026-03-01', '2026-03-02') === 1, 'дни между соседними датами');
check(daysBetween('2026-02-28', '2026-03-01') === 1, 'февраль переходит в март');
check(daysBetween('2026-12-31', '2027-01-01') === 1, 'год переходит в следующий');
check(daysBetween('2026-03-10', '2026-03-01') === -9, 'обратный порядок даёт отрицательное число дней');

check(shiftIso('2026-12-31', 1) === '2027-01-01', 'сдвиг через границу года');
check(shiftIso('2026-03-01', -1) === '2026-02-28', 'сдвиг назад через границу месяца');
check(shiftIso('2026-11-30', 0) === '2026-11-30', 'сдвиг на ноль не меняет дату');

check(weekdayOf('2026-03-02') === 0, '2 марта 2026 — понедельник');
check(weekdayOf('2026-03-08') === 6, '8 марта 2026 — воскресенье');

check(lastDayOfMonth('2026-02') === '2026-02-28', 'последний день февраля');
check(lastDayOfMonth('2028-02') === '2028-02-29', 'високосный февраль');
check(monthShift('2026-12', 1) === '2027-01', 'сдвиг месяца через год');
check(monthShift('2026-01', -1) === '2025-12', 'сдвиг месяца назад');
check(monthLabel('2026-03') === 'март 2026', 'подпись месяца по-русски');

const months = monthSpans('2026-11-15', '2027-01-10');
check(months.length === 3, 'горизонт режется по месяцам');
check(
  months.map((span) => `${span.key}:${span.days}`).join() === '2026-11:16,2026-12:31,2027-01:10',
  'месяцы считают только дни внутри горизонта'
);
check(months[0].label === 'ноябрь 2026', 'первый месяц горизонта назван');
check(monthSpans('2027-01-10', '2026-11-15').length === 0, 'перевёрнутый горизонт месяцев пуст');

const horizon = horizonRange(3, '2026-11-30');
check(
  horizon.from === '2026-11-01' && horizon.to === '2027-01-31',
  'горизонт начинается с месяца «сегодня» и длится три месяца'
);
check(horizonRange(6, '2026-11-30').to === '2027-04-30', 'полугодие заканчивается в апреле');
check(horizonRange(12, '2026-11-30').to === '2027-10-31', 'год заканчивается в октябре');
check(horizonRange(0, '2026-11-30').to === '2027-01-31', 'нулевой горизонт становится кварталом');

/* ---------- полоса проекта ---------- */

const stamp = new Date(2026, 2, 5, 12).getTime();
const exactSpan = projectSpan({ startDate: '2026-03-01', dueDate: '2026-04-30', createdAt: stamp });
check(exactSpan.start === '2026-03-01' && exactSpan.end === '2026-04-30', 'полоса проекта от начала до срока');
check(!exactSpan.undated, 'проект с датами не «без даты»');

const dueOnly = projectSpan({ startDate: '', dueDate: '2026-04-30', createdAt: stamp });
check(
  dueOnly.start === planner.localDate(stamp) && dueOnly.end === '2026-04-30',
  'без начала полоса стартует от создания проекта'
);

const cardDriven = projectSpan({ startDate: '', dueDate: '', createdAt: stamp }, [
  { dueDate: '2026-05-20' },
  { dueDate: '2026-04-10' }
]);
check(cardDriven.end === '2026-05-20', 'срок берётся у самой поздней карточки');

const undated = projectSpan({ startDate: '', dueDate: '', createdAt: stamp });
check(undated.undated && undated.start === '' && undated.end === '', 'проект без дат уходит в «Без даты»');
check(
  projectSpan({ startDate: '', dueDate: '', createdAt: 0 }).undated,
  'битая дата создания не ставит проект в 1970 год'
);
check(
  projectSpan({ startDate: '', dueDate: '2026-05-01', createdAt: stamp }).start === planner.localDate(stamp),
  'при сроке без начала полоса стартует от создания проекта'
);
check(
  projectSpan({ startDate: '', dueDate: '2026-05-01', createdAt: 0 }).start === '2026-05-01',
  'без даты создания одинокая полоса встаёт на срок'
);
check(
  projectSpan({ startDate: '2026-05-01', dueDate: '', createdAt: 0 }).start === '2026-05-01',
  'без срока полоса начинается с явного начала'
);

const reversedSpan = projectSpan({ startDate: '2026-05-01', dueDate: '2026-04-01', createdAt: stamp });
check(reversedSpan.end === '2026-05-01', 'срок раньше начала не ломает полосу');

check(spanLabel('2026-03-01', '2026-04-30') === '01.03 – 30.04.2026', 'подпись интервала в одном году');
check(spanLabel('2026-12-01', '2027-01-31') === '01.12.2026 – 31.01.2027', 'подпись интервала через год');
check(spanLabel('2026-03-01', '') === 'с 01.03.2026', 'подпись одного начала');
check(spanLabel('', '2026-04-30') === 'до 30.04.2026', 'подпись одного срока');
check(spanLabel('', '') === '', 'без дат подписи нет');

/* ---------- дорожки и наложения ---------- */

const lanes = assignLanes([
  { start: '2026-03-01', end: '2026-03-10' },
  { start: '2026-03-05', end: '2026-03-15' },
  { start: '2026-03-11', end: '2026-03-20' }
]);
check(lanes.join() === '0,1,0', 'пересекающиеся полосы получают разные дорожки');

const overlaps = findOverlaps([
  { id: 'a', title: 'Ремонт', start: '2026-03-01', end: '2026-03-05' },
  { id: 'b', title: 'Учёба', start: '2026-03-03', end: '2026-03-07' },
  { id: 'c', title: 'Дача', start: '2026-04-01', end: '2026-04-02' }
]);
check(overlaps.length === 1, 'наложение находится только у пересекающихся проектов');
check(
  overlaps[0].aId === 'a' && overlaps[0].bId === 'b' && overlaps[0].days === 3,
  'наложение считает общие дни'
);
check(findOverlaps([]).length === 0, 'без проектов наложений нет');

/* ---------- дела на горизонте ---------- */

const weekly = expandTask(
  { id: 'task-run', title: 'Пробежка', days: [0, 2], done: ['2026-03-02'] },
  '2026-03-02',
  '2026-03-15'
);
check(weekly.length === 4, 'повтор по понедельникам и средам даёт четыре вхождения за две недели');
check(
  weekly.map((item) => item.date).join() === '2026-03-02,2026-03-04,2026-03-09,2026-03-11',
  'даты повторов идут по дням недели'
);
check(weekly[0].done && !weekly[1].done, 'отметка выполнения относится к своей дате');
check(weekly[0].key === 'task-run@2026-03-02', 'у вхождения уникальный ключ');

const once = expandTask(
  { id: 'task-once', title: 'Врач', days: [], onceDate: '2026-03-10' },
  '2026-03-02',
  '2026-03-15'
);
check(once.length === 1 && once[0].date === '2026-03-10', 'разовое дело попадает одной датой');
check(
  expandTask(
    { id: 'task-out', title: 'Врач', days: [], onceDate: '2026-04-10' },
    '2026-03-02',
    '2026-03-15'
  ).length === 0,
  'разовое дело вне горизонта не рисуется'
);
check(
  expandTask({ id: 'task-empty', title: 'Без расписания', days: [] }, '2026-03-02', '2026-03-15')
    .length === 0,
  'дело без расписания дат не даёт'
);
check(
  expandTask({ id: 'task-bad', title: 'Мусор', days: [9, -1] }, '2026-03-02', '2026-03-15').length === 0,
  'несуществующие дни недели отбрасываются'
);

/* ---------- сборка модели ---------- */

const nowStamp = new Date(2026, 2, 1, 12).getTime();
const projects = [
  { id: 'p1', title: 'Ремонт', status: 'active', startDate: '2026-11-01', dueDate: '2026-12-31', createdAt: nowStamp },
  { id: 'p2', title: 'Учёба', status: 'active', startDate: '2026-12-15', dueDate: '2027-02-28', createdAt: nowStamp },
  { id: 'p3', title: 'Дача без дат', status: 'active', startDate: '', dueDate: '', createdAt: nowStamp }
];
const cards = [
  { id: 'c1', projectId: 'p1', title: 'Купить краску', column: 'todo', dueDate: '2026-11-10' },
  { id: 'c2', projectId: 'p1', title: 'Выбрать плитку', column: 'todo', dueDate: '' },
  { id: 'c3', projectId: 'p1', title: 'Вызвать сантехника', column: 'doing', dueDate: '2026-11-10' },
  { id: 'c4', projectId: 'p2', title: 'Глава 1', column: 'todo', dueDate: '' }
];
const tasks = [
  { id: 't1', title: 'Зарядка', days: [0, 2], onceDate: '', done: [] },
  { id: 't2', title: 'Встреча', days: [], onceDate: '2026-12-05', done: [] }
];
const events = [
  { id: 'e1', title: 'Экзамен', date: '2026-12-01' },
  { id: 'e2', title: 'Лето', date: '2027-06-01' }
];

const model = buildTimeline({
  projects,
  cards,
  tasks,
  events,
  from: '2026-11-01',
  to: '2027-01-31',
  today: '2026-12-10'
});

check(model.days === 92, 'горизонт считает дни включительно');
check(model.todayIndex === daysBetween('2026-11-01', '2026-12-10'), 'индекс «сегодня» считается от начала');
check(model.counts.projects === 2, 'на ленте только проекты с датами');
check(model.counts.cards === 2, 'считаются карточки со сроком');
check(model.counts.ideas === 2, 'карточки «Надо» без срока становятся идеями');
check(model.counts.events === 1, 'событие вне горизонта не попадает на ленту');
check(model.counts.tasks > 2, 'повтор дела разворачивается в несколько точек');

const projectRow = model.rows.find((row) => row.projectId === 'p1');
check(Boolean(projectRow) && projectRow.items[0].kind === 'project', 'первая полоса строки — сам проект');
check(
  projectRow.items[0].start === '2026-11-01' && projectRow.items[0].end === '2026-12-31',
  'полоса проекта получает даты начала и срока'
);
check(!projectRow.items[0].clipped, 'полоса внутри горизонта не обрезана');

const storedCards = projectRow.items.filter((item) => item.kind === 'card');
check(storedCards.length === 2, 'в строку проекта попадают только карточки со сроком');
check(storedCards[0].lane !== storedCards[1].lane, 'карточки на один день рисуются в разных дорожках');
check(model.rows.some((row) => row.key === 'tasks'), 'дела идут отдельной строкой');
check(
  model.rows
    .find((row) => row.key === 'tasks')
    .items.some((item) => item.title === 'Встреча'),
  'разовое дело попадает в строку дел'
);
check(model.rows.some((row) => row.key === 'events'), 'события идут отдельной строкой');
check(model.rows[0].projectId === 'p1' && model.rows[1].projectId === 'p2', 'строки проектов сортируются по началу');

const studyRow = model.rows.find((row) => row.projectId === 'p2');
check(studyRow.items[0].clipped, 'полоса за концом горизонта помечена обрезанной');

check(model.overlaps.length === 1 && model.overlaps[0].days === 17, 'наложение проектов считает общие дни');
check(model.sequence.map((step) => step.id).join() === 'p1,p2', 'последовательность идёт по началу проектов');
check(model.sequence[0].gapAfter === 0, 'пересекающиеся проекты не оставляют свободного окна');
check(model.sequence[1].gapAfter === null, 'у последнего проекта окна нет');
check(model.sequence[0].days === 61, 'длительность полосы считается включительно');
check(model.sequence[0].late === false, 'будущий срок не считается просроченным');
check(
  model.unscheduled.some((item) => item.kind === 'project' && item.id === 'p3'),
  'проект без дат уходит в «Без даты»'
);
check(
  model.unscheduled.some(
    (item) => item.kind === 'idea' && item.id === 'c2' && item.projectTitle === 'Ремонт'
  ),
  'идея знает свой проект'
);
check(model.months.map((span) => span.key).join() === '2026-11,2026-12,2027-01', 'шапка покрывает все месяцы горизонта');

const overdue = buildTimeline({
  projects: [
    {
      id: 'p4',
      title: 'Просрочен',
      status: 'active',
      startDate: '2026-10-01',
      dueDate: '2026-11-05',
      createdAt: nowStamp
    }
  ],
  from: '2026-11-01',
  to: '2026-12-31',
  today: '2026-12-10'
});
check(overdue.sequence[0].late, 'прошедший срок при незавершённом проекте помечается');

const early = buildTimeline({
  projects: [
    {
      id: 'p5',
      title: 'Позже',
      status: 'active',
      startDate: '2027-06-01',
      dueDate: '2027-06-30',
      createdAt: nowStamp
    }
  ],
  from: '2026-11-01',
  to: '2026-12-31',
  today: '2026-11-01'
});
check(early.todayIndex === 0, 'сегодня в первом дне горизонта');
check(early.rows[0].items[0].clipped, 'проект за горизонтом помечен обрезанным');

/* ---------- завершённые проекты в ленте ---------- */

const finishedProjects = [
  { id: 'p6', title: 'Готовый', status: 'done', startDate: '2026-11-03', dueDate: '2026-11-14', createdAt: nowStamp },
  { id: 'p7', title: 'Готовый без дат', status: 'done', startDate: '', dueDate: '', createdAt: nowStamp },
  { id: 'p8', title: 'Текущий', status: 'active', startDate: '2026-11-10', dueDate: '2026-11-20', createdAt: nowStamp }
];
const finishedCards = [
  { id: 'c6', projectId: 'p6', title: 'Сделано', column: 'done', dueDate: '2026-11-12' },
  { id: 'c7', projectId: 'p7', title: 'Идея', column: 'todo', dueDate: '' }
];

const withFinished = buildTimeline({
  projects: finishedProjects,
  cards: finishedCards,
  from: '2026-11-01',
  to: '2026-11-30'
});
check(withFinished.counts.projects === 2, 'без фильтра завершённый проект рисуется на ленте');
check(withFinished.counts.cards === 1, 'без фильтра видны карточки завершённого проекта');
check(
  withFinished.unscheduled.some((item) => item.kind === 'project' && item.id === 'p7'),
  'без фильтра завершённый проект без дат попадает в «Без даты»'
);

const hiddenFinished = buildTimeline({
  projects: finishedProjects,
  cards: finishedCards,
  from: '2026-11-01',
  to: '2026-11-30',
  withoutFinished: true
});
check(
  hiddenFinished.rows.length === 1 && hiddenFinished.rows[0].projectId === 'p8',
  'фильтр оставляет на ленте только текущие проекты'
);
check(
  hiddenFinished.counts.projects === 1 && hiddenFinished.counts.cards === 0,
  'карточки завершённых проектов не попадают в счётчики'
);
check(
  !hiddenFinished.unscheduled.some((item) => item.kind === 'project' && item.id === 'p7'),
  'завершённый проект без дат не висит в «Без даты»'
);
check(
  !hiddenFinished.unscheduled.some((item) => item.kind === 'idea' && item.id === 'c7'),
  'идеи завершённых проектов не попадают в «Без даты»'
);
check(
  hiddenFinished.sequence.length === 1 &&
    hiddenFinished.sequence[0].id === 'p8' &&
    hiddenFinished.overlaps.length === 0,
  'последовательность и наложения не видят завершённых проектов'
);
check(
  buildTimeline({
    projects: finishedProjects,
    from: '2026-11-01',
    to: '2026-11-30',
    withoutFinished: false
  }).counts.projects === 2,
  'явное withoutFinished: false ничего не скрывает'
);


const blank = buildTimeline({ from: '2027-01-31', to: '2026-11-01' });
check(blank.days === 0 && blank.rows.length === 0 && blank.todayIndex === -1, 'перевёрнутый горизонт даёт пустую модель');

const empty = buildTimeline({ from: '2026-11-01', to: '2026-11-30' });
check(empty.rows.length === 0 && empty.unscheduled.length === 0, 'пустые данные не создают строк');
check(empty.todayIndex === -1, 'без «сегодня» линии нет');

if (failures.length > 0) {
  console.error(`\nПровалено проверок: ${failures.length} из ${total}`);
  process.exit(1);
}
console.log(`\nВсе проверки ленты пройдены (${total}).`);