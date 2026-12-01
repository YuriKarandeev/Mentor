/**
 * Проверки адаптивной вёрстки страниц: мобильные медиа-правила не должны
 * растягивать документ шире экрана телефона.
 *
 * Причина появления проверок: в «Проектах» одноколоночный grid-трек «1fr»
 * раздувался до min-content горизонтальной ленты (668px при экране 390px),
 * документ становился шире экрана, и iOS показывал страницу «как на ПК»
 * через shrink-to-fit. Лечится «minmax(0, 1fr)».
 *
 * Разбор <style> из .svelte: без браузера, Dexie и сети.
 * Запуск: npm run test:responsive
 */
import fs from 'node:fs';
import path from 'node:path';

let total = 0;
const failures = [];
const check = (ok, message) => {
  total += 1;
  if (!ok) failures.push(message);
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${message}`);
};

const root = process.cwd();

/** Все .svelte-файлы каталога рекурсивно. */
const walk = (dir) => {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...walk(full));
    else if (entry.name.endsWith('.svelte')) found.push(full);
  }
  return found;
};

const styleOf = (file) => {
  const source = fs.readFileSync(file, 'utf8');
  const match = /<style[^>]*>([\s\S]*?)<\/style>/.exec(source);
  return match ? match[1] : '';
};

const parseDecls = (body) => {
  const decls = new Map();
  for (const chunk of body.split(';')) {
    const colon = chunk.indexOf(':');
    if (colon === -1) continue;
    const name = chunk.slice(0, colon).trim().toLowerCase();
    const value = chunk.slice(colon + 1).trim();
    if (name && !name.includes('{') && !name.includes('}')) decls.set(name, value);
  }
  return decls;
};

/**
 * Плоский список правил с медиа-контекстом.
 * Вложенность считается по скобкам, @media разворачивается рекурсивно.
 */
const parseRules = (css, media = '') => {
  const rules = [];
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let cursor = 0;
  while (cursor < source.length) {
    const open = source.indexOf('{', cursor);
    if (open === -1) break;
    const prelude = source.slice(cursor, open).trim();
    let depth = 1;
    let end = open + 1;
    while (end < source.length && depth > 0) {
      if (source[end] === '{') depth += 1;
      else if (source[end] === '}') depth -= 1;
      end += 1;
    }
    const body = source.slice(open + 1, end - 1);
    if (prelude.startsWith('@media')) {
      rules.push(...parseRules(body, prelude.replace(/^@media\s*/, '').trim()));
    } else if (prelude.startsWith('@')) {
      // @supports и подобные: заходим внутрь, медиа-контекст не меняется.
      rules.push(...parseRules(body, media));
    } else if (prelude) {
      rules.push({ media, selector: prelude, decls: parseDecls(body) });
    }
    cursor = end;
  }
  return rules;
};

const normalize = (value) => String(value ?? '').replace(/!important/g, '').trim().toLowerCase();

/** «1fr» или «repeat(1, 1fr)» — одноколоночная сетка без защиты от min-content. */
const isBareSingleColumn = (value) => {
  const flat = normalize(value).replace(/\s+/g, ' ');
  if (!flat.includes('1fr') || flat.includes('minmax')) return false;
  return /^(1fr|repeat\( ?1 ?, ?1fr ?\))$/.test(flat);
};

const px = (value) => {
  const match = /^(-?[\d.]+)px$/.exec(normalize(value));
  return match ? Number(match[1]) : Number.NaN;
};

const selectorsOf = (selector) =>
  selector
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

const pageFiles = walk(path.join(root, 'src/lib/pages'));
check(pageFiles.length > 0, 'найдены страницы с разметкой');

// 1. Одноколоночные сетки страниц задаются через minmax(0, 1fr), а не «1fr».
let gridChecked = 0;
for (const file of pageFiles) {
  const rel = path.relative(root, file).replace(/\\/g, '/');
  for (const rule of parseRules(styleOf(file))) {
    if (!rule.media) continue;
    if (!rule.decls.has('grid-template-columns')) continue;
    const pageGrid = selectorsOf(rule.selector).some((sel) => /\.(layout|board)$/.test(sel));
    if (!pageGrid) continue;
    gridChecked += 1;
    check(
      !isBareSingleColumn(rule.decls.get('grid-template-columns')),
      `${rel}: ${rule.selector} в ${rule.media} — «1fr» вместо «minmax(0, 1fr)» (риск переполнения экрана)`
    );
  }
}
check(gridChecked > 0, `одноколоночные сетки страниц найдены (${gridChecked})`);

// 2. «Проекты»: лента сжимается и прокручивается, а не растягивает страницу.
const projectsRules = parseRules(styleOf(path.join(root, 'src/lib/pages/ProjectsPage.svelte')))
  .filter((rule) => rule.media);

const mobileList = projectsRules.filter((rule) =>
  selectorsOf(rule.selector).includes('.projects')
);
check(mobileList.length > 0, 'Проекты: у ленты есть мобильные правила');
check(
  mobileList.some((rule) => normalize(rule.decls.get('flex-direction')) === 'row'),
  'Проекты: на телефоне лента горизонтальная'
);
check(
  mobileList.some((rule) => normalize(rule.decls.get('overflow-x')) === 'auto'),
  'Проекты: лента прокручивается по горизонтали (overflow-x: auto)'
);
check(
  mobileList.some((rule) => normalize(rule.decls.get('max-width')) === '100%'),
  'Проекты: лента не шире экрана (max-width: 100%)'
);

const mobileListCard = projectsRules.filter((rule) =>
  selectorsOf(rule.selector).includes('.list-card')
);
check(
  mobileListCard.some((rule) => normalize(rule.decls.get('min-width')) === '0'),
  'Проекты: колонка ленты не раздувается (min-width: 0)'
);

const mobileTiles = projectsRules.filter((rule) =>
  selectorsOf(rule.selector).includes('.projects li')
);
check(
  mobileTiles.some((rule) => normalize(rule.decls.get('scroll-snap-align')) === 'start'),
  'Проекты: плитки ленты прилипают при прокрутке (scroll-snap-align)'
);

// 3. Подвкладки «Проектов»: таблетки прокручиваются, а не растягивают страницу.
const projectPageRules = parseRules(styleOf(path.join(root, 'src/lib/pages/ProjectsPage.svelte')));
const projectTabs = projectPageRules.filter((rule) => selectorsOf(rule.selector).includes('.tabs'));
check(
  projectTabs.some((rule) => normalize(rule.decls.get('overflow-x')) === 'auto'),
  'Проекты: подвкладки прокручиваются по горизонтали (overflow-x: auto)'
);
const projectTabButtons = projectPageRules.filter((rule) =>
  selectorsOf(rule.selector).includes('.tab-btn')
);
check(
  projectTabButtons.some((rule) => normalize(rule.decls.get('flex')) === '0 0 auto'),
  'Проекты: кнопки подвкладок не сжимаются (flex: 0 0 auto)'
);

// 4. Тач-таргеты перемещения карточки на телефоне.
const mobileMoves = projectsRules.filter((rule) => selectorsOf(rule.selector).includes('.mv'));
check(
  mobileMoves.some(
    (rule) => px(rule.decls.get('width')) >= 40 && px(rule.decls.get('height')) >= 36
  ),
  'Проекты: кнопки перемещения на телефоне не меньше 40×36'
);

// 5. Без мета viewport мобильные медиа-правила не срабатывают вовсе.
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
check(
  /<meta[^>]+name="viewport"[^>]+width=device-width/i.test(html),
  'index.html: мета viewport содержит width=device-width'
);
check(
  !/user-scalable\s*=\s*no/i.test(html),
  'index.html: масштабирование не заблокировано (user-scalable=no)'
);

if (failures.length > 0) {
  console.error(`\nПровалено проверок: ${failures.length} из ${total}`);
  process.exit(1);
}
console.log(`\nВсе проверки адаптива пройдены (${total}).`);
