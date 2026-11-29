/**
 * Проверки чистых функций раздела «Здоровье»: состояния, слоты, лекарства
 * и календарная сетка. Без браузера, Dexie и сети.
 * Запуск: npm run test:health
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

const health = await import(pathToFileURL(path.resolve('src/lib/utils/health.ts')).href);

/* ---------- состояния ---------- */

check(health.normalizeHealthState('strongUp') === 'strongUp', 'состояние strongUp принимается');
check(health.normalizeHealthState('ok') === 'ok', 'состояние ok принимается');
check(health.normalizeHealthState('bad') === '', 'неизвестное состояние не подставляется');
check(health.normalizeHealthState(undefined) === '', 'пустое состояние остаётся пустым');

check(health.healthTone('strongUp') === 'good', 'подъём — хороший тон');
check(health.healthTone('up') === 'good', 'лёгкий плюс — хороший тон');
check(health.healthTone('ok') === 'neutral', 'норма — нейтральный тон');
check(health.healthTone('down') === 'bad', 'лёгкий минус — плохой тон');
check(health.healthTone('strongDown') === 'bad', 'спад — плохой тон');
check(health.healthTone('') === 'none', 'без состояния тон не назначается');

check(health.healthScore('strongUp') === 2 && health.healthScore('strongDown') === -2, 'оценки на краях шкалы');
check(health.healthScore('ok') === 0 && health.healthScore('нет') === 0, 'норма и мусор дают 0');

/* ---------- отметки по слотам ---------- */

const marks = health.normalizeHealthMarks({
  morning: true,
  day: 'да',
  evening: true,
  night: false
});
check(
  marks.morning === true && marks.day === false && marks.evening === true && marks.night === false,
  'отметки принимают только настоящие true'
);
check(health.healthSlotsTaken(marks) === 2, 'количество принятых слотов считается');
check(!health.healthMarksComplete(marks), 'неполный набор не считается завершённым');
check(
  health.healthMarksComplete({ morning: true, day: true, evening: true, night: true }),
  'все четыре слота — завершено'
);
check(health.nextHealthSlot(marks) === 'day', 'следующий слот — первый неотмеченный');
check(
  health.nextHealthSlot({ morning: true, day: true, evening: true, night: true }) === '',
  'когда отмечено всё, следующего слота нет'
);
check(health.healthSlotsTaken(null) === 0, 'null не превращается в отметки');

/* ---------- день ---------- */

check(health.healthDayFilled({ date: '2026-11-27', state: 'ok' }), 'день с состоянием заполнен');
check(
  health.healthDayFilled({ date: '2026-11-27', marks: { ...marks, day: false, night: false } }),
  'день только с приёмами тоже заполнен'
);
check(!health.healthDayFilled({ date: '2026-11-27', state: '', marks: health.emptyHealthMarks() }), 'пустой день не заполнен');
check(
  health.healthDaySummary({ date: '2026-11-27', state: 'ok', marks }) === 'Норма · 2 из 4 приёмов',
  'подпись дня собирает состояние и приёмы'
);
check(health.healthDaySummary(null) === 'День не отмечен', 'подпись пустого дня');
check(health.healthStateLabel('down') === 'Лёгкий −', 'подпись состояния для интерфейса');
check(health.healthStateLabel('bad') === 'Не отмечено', 'неизвестное состояние подписано как «не отмечено»');

/* ---------- лекарства ---------- */

check(health.normalizeHealthDose('200') === 200, 'доза из строки приводится к числу');
check(health.normalizeHealthDose(0.04) === 0, 'слишком маленькая доза становится 0');
check(health.normalizeHealthDose(5000) === 1000, 'доза ограничена 1000 мг');
check(health.normalizeHealthDose('abc') === 0, 'мусор в дозе — 0');

check(health.normalizeHealthSlot('evening') === 'evening', 'известный слот сохраняется');
check(health.normalizeHealthSlot('после обеда') === 'morning', 'неизвестный слот становится утром');

check(health.healthMedDoseLabel({ doseMg: 100 }) === '100 мг', 'подпись дозы');
check(health.healthMedDoseLabel({ doseMg: 0 }) === 'доза не указана', 'пустая доза подписана');
check(health.healthMedDoseLabel({ doseMg: 12.5 }) === '12.5 мг', 'дробная доза не округляется грубо');

const meds = [
  { id: 'm1', name: 'Магний', doseMg: 200, slot: 'evening', active: true },
  { id: 'm2', name: 'Аспирин', doseMg: 100, slot: 'morning', active: true },
  { id: 'm3', name: 'Старое', doseMg: 0, slot: 'morning', active: false }
];
check(
  meds.slice().sort(health.compareHealthMeds).map((med) => med.id).join() === 'm2,m1,m3',
  'сортировка лекарств: активные, затем слот и название'
);
check(
  health.healthMedsForSlot(meds, 'morning').map((med) => med.id).join() === 'm2',
  'в слоте показываются только активные лекарства'
);
check(
  health.healthMedsForSlot(meds, 'morning', { activeOnly: false }).length === 2,
  'режим справочника показывает и архивные'
);
check(health.healthMedsForSlot(meds, 'night').length === 0, 'пустой слот даёт пустой список');

/* ---------- календарь ---------- */

check(health.healthMonthOf('2026-11-27') === '2026-11', 'месяц извлекается из даты');
check(health.healthMonthOf('2026-11') === '2026-11', 'месяц принимается как есть');
check(health.healthMonthOf('2026-13') === '', 'несуществующий месяц отвергается');
check(health.healthMonthTitle('2026-11') === 'ноябрь 2026', 'заголовок месяца по-русски');
check(health.shiftHealthMonth('2026-12', 1) === '2027-01', 'сдвиг месяца переходит через год');
check(health.shiftHealthMonth('2026-01', -1) === '2025-12', 'сдвиг назад переходит через год');

const grid = health.healthMonthGrid('2026-11');
check(grid.length === 42, 'сетка всегда шесть недель');
check(grid[0].date === '2026-10-26', 'сетка начинается с понедельника перед первым числом');
check(grid[0].inMonth === false && grid[6].inMonth === true, 'дни соседнего месяца помечены');
check(grid.some((cell) => cell.date === '2026-11-30' && cell.inMonth), 'последний день месяца на месте');
check(health.healthMonthGrid('мусор').length === 0, 'битый месяц не рисует сетку');

/* ---------- серия ---------- */

const history = [
  { date: '2026-11-27', state: 'ok' },
  { date: '2026-11-26', state: 'up' },
  { date: '2026-11-25', marks: { morning: true, day: false, evening: false, night: false } }
];
check(health.healthStreak(history, '2026-11-27') === 3, 'серия считает три заполненных дня подряд');
check(
  health.healthStreak(
    [...history, { date: '2026-11-24', state: '', marks: health.emptyHealthMarks() }],
    '2026-11-27'
  ) === 3,
  'пустой день разрывает серию'
);
check(health.healthStreak([], '2026-11-27') === 0, 'пустая история даёт серию 0');

if (failures.length > 0) {
  console.error(`\nПровалено проверок: ${failures.length}`);
  process.exit(1);
}
console.log(`\nВсе проверки здоровья пройдены (${total.value}).`);
