/**
 * Этап 0 переезда: только читает копию «Ассистента» и печатает инвентарь.
 *
 * Ничего не пишет в приложение и не требует браузера. Нужен, чтобы до импорта
 * увидеть, сколько данных в старой копии, что не переносится и где сработают
 * надгробия.
 *
 * Запуск:
 *   npm run report:assistant -- "C:\path\to\assistant-export.json"
 *   npm run report:assistant -- "C:\path\to\assistant-export.json" --json
 *   npm run report:assistant -- "C:\path\to\assistant-export.json" --health
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const file = process.argv[2];
const asJson = process.argv.includes('--json');
/** Показать вариант с переносом здоровья в раздел «Здоровье». */
const withHealth = process.argv.includes('--health');
if (!file) {
  console.error('Укажите путь к JSON-копии «Ассистента».');
  console.error('Пример: npm run report:assistant -- "C:\\backup\\assistant.json"');
  process.exit(1);
}

const load = (target) => import(pathToFileURL(path.resolve(target)).href);

try {
  const raw = await readFile(path.resolve(file), 'utf8');
  const backup = await load('src/lib/utils/assistant-backup.ts');
  const parsed = backup.parseAssistantBackup(JSON.parse(raw));
  const plan = backup.planAssistantImport(parsed, withHealth ? { health: 'module' } : {});
  const cards = plan.projects.reduce((sum, project) => sum + project.cards.length, 0);
  const noteCount = (kind) => plan.notes.filter((note) => note.kind === kind).length;
  const report = {
    file: path.resolve(file),
    source: parsed.source,
    sourceCounts: parsed.sourceCounts,
    parsed: {
      events: parsed.events.length,
      tasks: parsed.tasks.length,
      projects: parsed.projects.length,
      cards: parsed.cards.length,
      works: parsed.works.length,
      programs: parsed.programs.length,
      healthDays: parsed.healthDays.length,
      meds: parsed.meds.length,
      messages: parsed.messages.length,
      invalid: parsed.invalid,
      tombstoned: parsed.skippedTombstones,
      truncated: parsed.truncated
    },
    planned: {
      events: plan.events.length,
      tasks: plan.tasks.length,
      backlog: plan.backlog.length,
      projects: plan.projects.length,
      programs: plan.programs.length,
      cards,
      notes: plan.notes.length,
      healthDays: plan.healthDays.length,
      healthMeds: plan.healthMeds.length,
      workNotes: noteCount('work'),
      chatNotes: noteCount('chat'),
      healthNotes: noteCount('health'),
      mirroredCards: plan.skipped.mirroredCards,
      orphanMirrors: plan.skipped.orphanMirrors,
      tasksWithoutDate: plan.skipped.tasksWithoutDate
    },
    unsupported: parsed.unsupported,
    tombstones: parsed.tombstones,
    healthIncluded: withHealth,
    warnings: plan.warnings
  };

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Файл: ${report.file}`);
    console.log(`Источник: ${report.source}`);
    console.log('');
    console.log('В старой копии:');
    console.log(`  события: ${report.sourceCounts.events}`);
    console.log(`  дела: ${report.sourceCounts.tasks}`);
    console.log(`  проекты: ${report.sourceCounts.projects}`);
    console.log(`  свободные карточки: ${report.sourceCounts.cards}`);
    console.log(`  здоровье: ${report.sourceCounts.healthDays} дн.`);
    console.log(`  лекарства: ${report.sourceCounts.meds}`);
    console.log(`  работы: ${report.sourceCounts.works}`);
    console.log(`  программы: ${report.sourceCounts.programs}`);
    console.log(`  сообщения: ${report.sourceCounts.messages}`);
    console.log(`  надгробия: ${report.sourceCounts.tombstones}`);
    console.log('');
    console.log('После разбора:');
    console.log(`  события: ${report.parsed.events}`);
    console.log(`  дела: ${report.parsed.tasks}`);
    console.log(`  проекты: ${report.parsed.projects}`);
    console.log(`  карточки: ${report.parsed.cards}`);
    console.log(`  работы: ${report.parsed.works}`);
    console.log(`  программы: ${report.parsed.programs}`);
    console.log(`  здоровье: ${report.parsed.healthDays} дн.`);
    console.log(`  лекарства: ${report.parsed.meds}`);
    console.log(`  сообщения: ${report.parsed.messages}`);
    console.log(`  мусор: ${report.parsed.invalid}`);
    console.log(`  скрыто надгробиями: ${report.parsed.tombstoned}`);
    console.log(`  обрезано полей: ${report.parsed.truncated}`);
    console.log('');
    console.log('Будет записано:');
    console.log(`  события: ${report.planned.events}`);
    console.log(`  дела со сроком: ${report.planned.tasks}`);
    console.log(`  дела без срока в «${backup.NO_DATE_PROJECT}»: ${report.planned.backlog}`);
    console.log(`  проекты: ${report.planned.projects}`);
    console.log(`  программы-проекты: ${report.planned.programs}`);
    console.log(`  карточки: ${report.planned.cards}`);
    console.log(`  архивные заметки: ${report.planned.notes}`);
    console.log(`    работы: ${report.planned.workNotes}`);
    console.log(`    чат: ${report.planned.chatNotes}`);
    console.log(`  здоровье в раздел: ${report.planned.healthDays} дн.`);
    console.log(`  лекарства в справочник: ${report.planned.healthMeds}`);
    console.log(
      `  здоровье включено: ${report.healthIncluded ? 'да (--health)' : 'нет (добавьте --health)'}`
    );
    console.log(`  карточки-зеркала пропущены: ${report.planned.mirroredCards}`);
    console.log(`  зеркала без дела сохранены: ${report.planned.orphanMirrors}`);
    if (report.warnings.length > 0) {
      console.log('');
      console.log('Предупреждения:');
      for (const warning of report.warnings) console.log(`  - ${warning}`);
    }
    console.log('');
    console.log('Повторный импорт безопасен: id детерминированные, запись идёт одной транзакцией.');
  }
} catch (error) {
  console.error(`Не удалось прочитать копию: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
