/**
 * Проверки резервной копии: разбор JSON, защита от повреждённых файлов
 * и чистая логика плана замены. Без браузера, Dexie и сети.
 * Запуск: npm run test:backup
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const failures = [];
const total = { value: 0 };
const check = (ok, message) => {
  total.value += 1;
  if (!ok) failures.push(message);
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${message}`);
};

const schema = await import(pathToFileURL(path.resolve('src/lib/db/schema.ts')).href);
const backup = await import(pathToFileURL(path.resolve('src/lib/utils/backup.ts')).href);
const apply = await import(pathToFileURL(path.resolve('src/lib/utils/backup-apply.ts')).href);

/** Минимальная валидная копия выбранной версии: все существовавшие разделы пусты. */
function makeBackup(version = schema.SCHEMA_VERSION) {
  const data = {
    version,
    exportedAt: '2026-11-30T10:00:00.000Z',
    kv: []
  };
  for (const spec of schema.BACKUP_TABLES) {
    if (version >= spec.since) data[spec.name] = [];
  }
  if (version >= schema.BACKUP_TOMBSTONES_SINCE) data.tombstones = [];
  return data;
}

function rejects(fn, fragment, message) {
  try {
    fn();
    check(false, `${message}: ошибка не возникла`);
  } catch (error) {
    check(
      error instanceof Error && error.message.includes(fragment),
      `${message}: «${error instanceof Error ? error.message : String(error)}»`
    );
  }
}

/* ---------- разбор ---------- */

const empty = backup.parseBackup(makeBackup());
check(empty.version === schema.SCHEMA_VERSION, 'версия копии читается');
check(empty.managed.length === schema.BACKUP_TABLES.length, 'все разделы текущей версии управляются');
check(empty.counts.topics === 0, 'пустой раздел считается нулём');
check(empty.profileManaged && empty.profile === null, 'kv без профиля означает удаление профиля');
check(empty.tombstonesManaged && empty.tombstones.length === 0, 'надгробия v7 читаются');
check(empty.preserved.length === 0, 'в актуальной копии нет сохраняемых в стороне разделов');
check(
  backup.summarizeBackup(empty).includes(`версия ${schema.SCHEMA_VERSION}`),
  'отчёт предпросмотра содержит версию'
);

rejects(() => backup.parseBackup('{'), 'Не удалось прочитать JSON', 'битый JSON отклоняется');

const future = makeBackup();
future.version = schema.SCHEMA_VERSION + 1;
rejects(() => backup.parseBackup(future), 'более новой версией', 'копия из будущего отклоняется');

const noVersion = makeBackup();
delete noVersion.version;
rejects(() => backup.parseBackup(noVersion), 'нет корректной версии', 'копия без версии отклоняется');

const noPlans = makeBackup();
delete noPlans.plans;
rejects(() => backup.parseBackup(noPlans), 'нет раздела «Планы»', 'пропавший раздел отклоняется');

const wrongTable = makeBackup();
wrongTable.notes = {};
rejects(() => backup.parseBackup(wrongTable), 'должен быть массивом', 'неверный тип раздела отклоняется');

const noId = makeBackup();
noId.topics = [{ title: 'Без id' }];
rejects(() => backup.parseBackup(noId), 'нет поля id', 'запись без id отклоняется');

const duplicate = makeBackup();
duplicate.topics = [{ id: 't1' }, { id: 't1' }];
rejects(() => backup.parseBackup(duplicate), 'повторяется id', 'дубль id отклоняется');

const badMonth = makeBackup();
badMonth.budgets = [{ id: '2026-13' }];
rejects(() => backup.parseBackup(badMonth), 'должен быть месяцем', 'кривой месяц бюджета отклоняется');

const badHealth = makeBackup();
badHealth.healthDays = [{ id: '2026-11-30', date: '2026-11-29' }];
rejects(() => backup.parseBackup(badHealth), 'не совпадает с id', 'дата дня здоровья сверяется с id');

const badDateId = makeBackup();
badDateId.healthDays = [{ id: '2026-11-30x', date: '2026-11-30x' }];
rejects(() => backup.parseBackup(badDateId), 'должен быть датой', 'хвост в id даты отклоняется');

const duplicateProfile = makeBackup();
duplicateProfile.kv = [
  { key: 'profile', value: { goals: [] } },
  { key: 'profile', value: { goals: [] } }
];
rejects(() => backup.parseBackup(duplicateProfile), 'профиль встречается дважды', 'дубль профиля отклоняется');

const badTombstone = makeBackup();
badTombstone.tombstones = [{ type: 'invoice', refId: 'x' }];
rejects(() => backup.parseBackup(badTombstone), 'неизвестный тип', 'неизвестное надгробие отклоняется');

const conflict = makeBackup();
conflict.topics = [{ id: 't1' }];
conflict.tombstones = [{ type: 'topic', refId: 't1' }];
rejects(() => backup.parseBackup(conflict), 'конфликтует с записью', 'надгробие и запись одного id конфликтуют');

const profileConflict = makeBackup();
profileConflict.kv = [{ key: 'profile', value: { goals: [] } }];
profileConflict.tombstones = [{ type: 'profile', refId: 'main' }];
rejects(
  () => backup.parseBackup(profileConflict),
  'одновременно содержит профиль',
  'профиль и его надгробие конфликтуют'
);

/* ---------- старая копия ---------- */

const oldData = makeBackup(6);
delete oldData.kv;
const old = backup.parseBackup(oldData);
check(old.preserved.includes('healthDays') && old.preserved.includes('healthMeds'), 'старая копия не трогает здоровье');
check(!old.managed.includes('healthDays'), 'здоровье не входит в управляемые разделы v6');
check(!old.profileManaged, 'без kv профиль сохраняется');
check(!old.tombstonesManaged, 'в v6 надгробия не читаются');

/* ---------- план замены ---------- */

const planData = makeBackup();
planData.topics = [
  { id: 't1', title: 'Тема 1', createdAt: 100, updatedAt: 200, srvUpdatedAt: { seconds: 1 } },
  { id: 't2', title: 'Тема 2' }
];
planData.plans = [{ id: 'p1', topicId: 't1', title: 'План', createdAt: 50 }];
planData.memory = [{ topicId: 't1', text: 'Память' }];
planData.projects = [{ id: 'pr1', title: 'Ремонт' }, { id: 'pr2', title: 'Дача', startDate: '2026-05-01' }];
planData.kv = [
  { key: 'profile', value: { name: 'Ученик', goals: ['цель'], interests: ['код'], updatedAt: 5 } },
  { key: 'settings', value: { deepseekKey: 'secret' } }
];
planData.tombstones = [
  { type: 'plan', refId: 'p2' },
  { type: 'plan', refId: 'p9' }
];
const parsedPlan = backup.parseBackup(planData);
const current = {
  ids: { topics: ['t1', 't3'], plans: ['p1'], memory: [] },
  tombstones: [
    { type: 'topic', refId: 't2' },
    { type: 'plan', refId: 'p2' },
    { type: 'healthDay', refId: '2026-11-01' }
  ]
};
const plan = backup.buildRestorePlan(parsedPlan, current, 1000);

check(plan.restoreAt === 1000, 'план использует момент восстановления');
check(plan.rows.topics?.length === 2, 'строки копии попадают в план');
const restored = plan.rows.topics.find((row) => row.id === 't1');
check(restored.updatedAt === 1000 && restored.dirty === 1, 'строка помечается к отправке');
check(restored.createdAt === 100, 'исходный createdAt сохраняется');
check(!('srvUpdatedAt' in restored), 'серверная метка из копии удаляется');
check(plan.rows.topics.find((row) => row.id === 't2').createdAt === 1000, 'без createdAt ставится время восстановления');
check(
  plan.profile.value?.name === 'Ученик' && plan.profile.value.updatedAt === 1000,
  'профиль восстанавливается с новой меткой'
);
check(plan.profile.value.goals.join() === 'цель', 'массивы профиля сохраняются');
check(plan.rows.memory?.length === 1 && !('createdAt' in plan.rows.memory[0]), 'у памяти нет лишнего createdAt');
check(
  plan.rows.projects.find((row) => row.id === 'pr1').startDate === '',
  'старый проект без начала восстанавливается с пустой строкой'
);
check(
  plan.rows.projects.find((row) => row.id === 'pr2').startDate === '2026-05-01',
  'начало проекта из копии сохраняется'
);

const tombIds = plan.tombstones.map((row) => row.id);
check(tombIds.includes('topic:t3'), 'лишняя локальная тема получает надгробие');
check(!tombIds.includes('topic:t2'), 'восстановленная тема снимает старое надгробие');
check(tombIds.includes('plan:p2') && tombIds.includes('plan:p9'), 'старые удаления планов сохраняются');
check(tombIds.includes('healthDay:2026-11-01'), 'старое надгробие управляемого раздела сохраняется');
check(!tombIds.includes('profile:main'), 'восстановленный профиль не удаляется');
check(plan.tombstoneTypes.includes('topic') && plan.tombstoneTypes.includes('profile'), 'типы надгробий заменяются');
check(plan.tombstoneTypes.includes('healthDay'), 'в v7 здоровье тоже управляется');

const oldPlan = backup.buildRestorePlan(
  old,
  {
    ids: { topics: ['live'], healthDays: ['2026-11-30'] },
    tombstones: [
      { type: 'healthDay', refId: '2026-11-30' },
      { type: 'profile', refId: 'main' }
    ]
  },
  2000
);
check(oldPlan.preservedTables.includes('healthDays'), 'старый план сохраняет здоровье');
check(!oldPlan.tombstoneTypes.includes('healthDay'), 'старый план не переписывает здоровье');
check(!oldPlan.profile.managed && !oldPlan.tombstoneTypes.includes('profile'), 'старый план не трогает профиль');
check(oldPlan.tombstones.some((row) => row.id === 'topic:live'), 'старый план удаляет лишнюю тему');

const removedProfile = backup.parseBackup(makeBackup());
const removedPlan = backup.buildRestorePlan(
  removedProfile,
  { ids: {}, tombstones: [] },
  3000
);
check(removedPlan.profile.value === null, 'пустой kv удаляет профиль');
check(removedPlan.tombstones.some((row) => row.id === 'profile:main'), 'удаление профиля отправляется надгробием');

const profileGone = backup.buildRestorePlan(
  removedProfile,
  { ids: {}, tombstones: [] },
  4000
);
check(profileGone.tombstones.some((row) => row.id === 'profile:main'), 'надгробие профиля нужно даже без локального профиля');

/* ---------- применение плана к хранилищу ---------- */

/** Хранилище в памяти: повторяет ровно те операции, которые нужны плану. */
class MemoryTarget {
  constructor({ ids = {}, tombstones = [], kv = {} } = {}) {
    this.tables = {};
    for (const [name, list] of Object.entries(ids)) {
      this.tables[name] = new Map(list.map((id) => [id, { id }]));
    }
    this.tombstones = tombstones.map((row) => ({ ...row }));
    this.kv = { ...kv };
    this.replaced = [];
  }

  async listIds(name) {
    return [...(this.tables[name]?.keys() ?? [])];
  }

  async listTombstones() {
    return this.tombstones.map((row) => ({ type: row.type, refId: row.refId }));
  }

  async replaceTable(name, rows) {
    this.replaced.push(name);
    this.tables[name] = new Map(rows.map((row) => [String(row.id), row]));
  }

  async writeProfile(value) {
    this.kv.profile = value;
  }

  async deleteProfile() {
    delete this.kv.profile;
  }

  async deleteTombstones(types) {
    const managed = new Set(types);
    this.tombstones = this.tombstones.filter((row) => !managed.has(row.type));
  }

  async writeTombstones(rows) {
    for (const row of rows) this.tombstones.push({ ...row });
  }
}

const liveTarget = new MemoryTarget({
  ids: { topics: ['t1', 't3'], plans: ['p1'], memory: [] },
  tombstones: [
    { type: 'topic', refId: 't2' },
    { type: 'plan', refId: 'p2' },
    { type: 'healthDay', refId: '2026-11-01' }
  ],
  kv: { profile: { name: 'Старый' }, deepseekKey: 'secret', theme: 'dark' }
});
const applied = await apply.applyRestorePlan(parsedPlan, liveTarget, 5000);

check(
  [...liveTarget.tables.topics.keys()].join() === 't1,t2',
  'применение: лишняя тема исчезла, строки копии записаны'
);
check(liveTarget.tables.plans.size === 1 && liveTarget.tables.memory.size === 1, 'применение: остальные разделы заменены');
check(
  liveTarget.kv.deepseekKey === 'secret' && liveTarget.kv.theme === 'dark',
  'применение: ключ API и тема оформления не тронуты'
);
check(
  liveTarget.kv.profile?.name === 'Ученик' && liveTarget.kv.profile.updatedAt === 5000,
  'применение: профиль из копии записан с меткой восстановления'
);
const sentTomb = liveTarget.tombstones.find((row) => row.id === 'topic:t3');
check(Boolean(sentTomb) && sentTomb.dirty === 1 && sentTomb.deletedAt === 5000, 'применение: удаление уходит с меткой времени');
check(
  liveTarget.tombstones.some((row) => row.type === 'healthDay' && row.refId === '2026-11-01'),
  'применение: чужие надгробия управляемых разделов сохраняются'
);
check(
  !liveTarget.tombstones.some((row) => row.id === 'topic:t2'),
  'применение: надгробие восстановленной записи снимается'
);
check(applied.rows === 6, 'применение: в отчёте верное число строк');
check(applied.tombstones === 4, 'применение: в отчёте верное число надгробий');
check(applied.profile === 'replaced', 'применение: профиль заменён');
check(applied.tables.includes('topics') && applied.tables.includes('healthMeds'), 'применение: заменены все управляемые разделы');

const emptyProfileTarget = new MemoryTarget({
  kv: { profile: { name: 'Старый' }, deepseekKey: 'secret' }
});
const removedResult = await apply.applyRestorePlan(removedProfile, emptyProfileTarget, 6000);
check(!('profile' in emptyProfileTarget.kv), 'применение: пустой kv удаляет профиль');
check(emptyProfileTarget.kv.deepseekKey === 'secret', 'применение: удаление профиля не трогает ключ API');
check(removedResult.profile === 'removed', 'применение: отчёт говорит об удалении профиля');
check(
  emptyProfileTarget.tombstones.some((row) => row.id === 'profile:main'),
  'применение: удаление профиля отправляется надгробием'
);

const oldTarget = new MemoryTarget({
  ids: { topics: ['live'], healthDays: ['2026-11-30'] },
  tombstones: [
    { type: 'healthDay', refId: '2026-11-30' },
    { type: 'profile', refId: 'main' }
  ],
  kv: { profile: { name: 'Локальный' }, deepseekKey: 'secret' }
});
const oldResult = await apply.applyRestorePlan(old, oldTarget, 7000);
check(oldTarget.replaced.includes('topics'), 'старая копия: управляемые разделы заменяются');
check(!oldTarget.replaced.includes('healthDays'), 'старая копия: здоровье не переписывается');
check(oldTarget.tables.healthDays.has('2026-11-30'), 'старая копия: дни здоровья остались на месте');
check(
  oldTarget.tombstones.some((row) => row.type === 'healthDay' && row.refId === '2026-11-30'),
  'старая копия: надгробия здоровья не стираются'
);
check(oldTarget.kv.profile?.name === 'Локальный', 'старая копия: профиль не тронут');
check(oldResult.profile === 'kept', 'старая копия: отчёт говорит, что профиль сохранён');
check(oldResult.preserved.includes('healthDays'), 'старая копия: здоровье попало в сохранённые разделы');

if (failures.length > 0) {
  console.error(`\n${failures.length} из ${total.value} проверок не прошли:`);
  for (const failure of failures) console.error(`— ${failure}`);
  process.exit(1);
}
console.log(`\nВсе ${total.value} проверок копии прошли.`);

