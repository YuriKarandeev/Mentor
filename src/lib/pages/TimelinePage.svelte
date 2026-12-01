<script lang="ts">
  import {
    allEvents,
    allProjectCards,
    allProjects,
    allTasks,
    type PlannerEvent,
    type PlannerTask,
    type Project,
    type ProjectCard
  } from '../db/db';
  import { router } from '../router.svelte';
  import { sync } from '../sync/state.svelte';
  import { localDate } from '../utils/planner';
  import { isFinished, spanLabel } from '../utils/projects';
  import {
    buildTimeline,
    daysBetween,
    horizonRange,
    shiftIso,
    weekdayOf,
    type TimelineItem,
    type TimelineRow
  } from '../utils/timeline';

  /** Горизонты диаграммы в месяцах: квартал, полугодие, год. */
  const HORIZONS = [3, 6, 12];

  let projects = $state<Project[]>([]);
  let cards = $state<ProjectCard[]>([]);
  let tasks = $state<PlannerTask[]>([]);
  let events = $state<PlannerEvent[]>([]);
  let loading = $state(true);

  let months = $state(6);
  /** Обзор — без номеров дней; «по дням» — с ними и с широкой шкалой. */
  let scale = $state<'months' | 'days'>('months');
  let showCards = $state(true);
  let showTasks = $state(true);
  let showEvents = $state(false);
  /** Завершённые проекты на ленте скрыты по умолчанию: ресурсы они уже не занимают. */
  let showFinished = $state(false);

  const today = localDate(Date.now());
  const dayWidth = $derived(scale === 'days' ? 22 : 4);
  const range = $derived(horizonRange(months, today));

  const model = $derived(
    buildTimeline({
      projects,
      cards: showCards ? cards : [],
      tasks: showTasks ? tasks : [],
      events: showEvents ? events : [],
      from: range.from,
      to: range.to,
      today,
      withoutFinished: !showFinished
    })
  );

  /** Сколько завершённых проектов скрыто фильтром — подсказка в пустой ленте. */
  const finishedCount = $derived(projects.filter(isFinished).length);

  /** Проекты с датами наоборот: срок раньше начала — полоса врёт. */
  const reversed = $derived(
    projects.filter(
      (project) =>
        project.status !== 'done' &&
        project.startDate &&
        project.dueDate &&
        project.startDate > project.dueDate
    )
  );

  /** Проекты, чья полоса пересекается с другим: подсвечиваем красным. */
  const overlapIds = $derived(
    new Set(model.overlaps.flatMap((overlap) => [overlap.aId, overlap.bId]))
  );

  const empty = $derived(!loading && model.rows.length === 0 && model.unscheduled.length === 0);

  async function load(): Promise<void> {
    const [list, board, taskRows, eventRows] = await Promise.all([
      allProjects(),
      allProjectCards(),
      allTasks(),
      allEvents()
    ]);
    projects = list;
    cards = board;
    tasks = taskRows;
    events = eventRows;
    loading = false;
  }

  $effect(() => {
    // revision — синхронизация принесла чужие изменения.
    sync.revision;
    void load();
  });

  function leftOf(item: TimelineItem): number {
    return Math.max(0, daysBetween(model.from, item.start)) * dayWidth;
  }

  function widthOf(item: TimelineItem): number {
    const start = Math.max(0, daysBetween(model.from, item.start));
    const end = Math.min(model.days - 1, daysBetween(model.from, item.end));
    const length = Math.max(1, end - start + 1);
    // Точка не должна исчезнуть на узкой шкале; полоса — не короче 6 px.
    return Math.max(Math.min(dayWidth, 10), length * dayWidth - 2);
  }

  function rowHeight(row: TimelineRow): number {
    if (row.kind !== 'project') return 34;
    const lanes = row.items.reduce(
      (max, item) => (item.kind === 'card' ? Math.max(max, item.lane + 1) : max),
      0
    );
    return Math.max(44, 34 + lanes * 12);
  }

  function ruDate(iso: string): string {
    return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
  }

  function tip(item: TimelineItem): string {
    if (item.kind === 'project') return `${item.title} · ${spanLabel(item.start, item.end)}`;
    const prefix = item.kind === 'card' ? 'Карточка, срок' : item.kind === 'task' ? 'Дело' : 'Событие';
    return `${item.title} · ${prefix} ${ruDate(item.start)}`;
  }

  function pluralDays(value: number): string {
    const mod10 = value % 10;
    const mod100 = value % 100;
    if (mod10 === 1 && mod100 !== 11) return 'день';
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'дня';
    return 'дней';
  }

  function openItem(item: TimelineItem): void {
    if (item.kind === 'project' || item.kind === 'card') {
      if (item.projectId) router.go(`/projects/${encodeURIComponent(item.projectId)}`);
      return;
    }
    router.go(item.kind === 'task' ? '/tasks' : '/calendar');
  }

  function openProject(id: string): void {
    router.go(`/projects/${encodeURIComponent(id)}`);
  }
</script>

<div class="page">
  <header class="page-head">
    <div>
      <h1>Лента</h1>
      <p class="muted small">
        Проекты, их карточки, дела и события на одной шкале. Поля «Начало» и «Срок» в проекте
        задают полосу, остальное подтягивается само. Завершённые проекты скрыты — их включает
        фильтр «Завершённые».
      </p>
    </div>
    <div class="row wrap" style="gap: 6px">
      {#each HORIZONS as value (value)}
        <button
          class="btn btn-sm"
          class:btn-primary={months === value}
          onclick={() => (months = value)}
        >
          {value} мес
        </button>
      {/each}
      <button class="btn btn-sm" onclick={() => (scale = scale === 'days' ? 'months' : 'days')}>
        {scale === 'days' ? 'Обзор' : 'По дням'}
      </button>
    </div>
  </header>

  <div class="row wrap filters">
    <label class="toggle">
      <input type="checkbox" bind:checked={showCards} />
      Карточки
    </label>
    <label class="toggle">
      <input type="checkbox" bind:checked={showTasks} />
      Дела
    </label>
    <label class="toggle">
      <input type="checkbox" bind:checked={showEvents} />
      События
    </label>
    <label class="toggle" title="Завершённые проекты занимают место на шкале, но ресурсы уже не держат">
      <input type="checkbox" bind:checked={showFinished} />
      Завершённые
    </label>
    <span class="grow"></span>
    <span class="chip">{spanLabel(model.from, model.to)}</span>
    {#if model.todayIndex >= 0}
      <span class="chip chip-accent">сегодня в ленте</span>
    {/if}
  </div>

  {#if loading}
    <p class="mute small">Загрузка…</p>
  {:else if empty}
    <div class="card empty">
      <strong>На ленте пока пусто</strong>
      <p class="mute small">
        Создайте проект с датой начала, поставьте карточке срок или заведите дело — всё появится
        здесь.
      </p>
      {#if finishedCount > 0 && !showFinished}
        <p class="mute small">
          Завершённых проектов: {finishedCount}. Они скрыты — включите фильтр «Завершённые», чтобы
          увидеть их полосы.
        </p>
      {/if}
    </div>
  {:else}
    <div class="timeline-card card">
      <div class="scroll">
        <div class="timeline" style={`--track-w:${model.days * dayWidth}px`}>
          <div class="head">
            <div class="head-cell label-cell">Проект</div>
            <div class="head-cell scale-cell">
              <div class="months">
                {#each model.months as span (span.key)}
                  <div class="month" style={`width:${span.days * dayWidth}px`}>{span.label}</div>
                {/each}
              </div>
              {#if scale === 'days'}
                <div class="days">
                  {#each Array.from({ length: model.days }, (_, index) => index) as index (index)}
                    {@const date = shiftIso(model.from, index)}
                    <div
                      class="day"
                      class:weekend={weekdayOf(date) >= 5}
                      class:today={index === model.todayIndex}
                      style={`width:${dayWidth}px`}
                    >
                      {date.slice(8, 10)}
                    </div>
                  {/each}
                </div>
              {/if}
            </div>
          </div>

          {#each model.rows as row (row.key)}
            <div class="row" style={`min-height:${rowHeight(row)}px`}>
              <button
                class="row-label"
                onclick={() => row.projectId && openProject(row.projectId)}
                disabled={!row.projectId}
              >
                <span class="row-title">{row.title}</span>
                <span class="tiny mute">
                  {row.kind === 'project'
                    ? `${Math.max(0, row.items.length - 1)} карт.`
                    : `${row.items.length} шт.`}
                </span>
              </button>
              <div class="track">
                {#each row.items as item (item.key)}
                  <button
                    class="bar"
                    class:bar-project={item.kind === 'project'}
                    class:bar-card={item.kind === 'card'}
                    class:bar-task={item.kind === 'task'}
                    class:bar-event={item.kind === 'event'}
                    class:bar-done={item.done}
                    class:bar-overlap={item.kind === 'project' && overlapIds.has(item.projectId ?? '')}
                    style={`left:${leftOf(item)}px; width:${widthOf(item)}px; transform:translateY(${item.lane * 12}px)`}
                    title={tip(item)}
                    aria-label={tip(item)}
                    onclick={() => openItem(item)}
                  >
                    {#if item.kind === 'project' || (item.kind === 'card' && dayWidth > 10)}
                      <span class="bar-title">{item.title}</span>
                    {/if}
                  </button>
                {/each}
              </div>
            </div>
          {/each}

          {#if model.todayIndex >= 0}
            <div
              class="today"
              style={`left: calc(var(--label-w) + ${model.todayIndex * dayWidth + dayWidth / 2}px)`}
              aria-hidden="true"
            >
              <span>сегодня</span>
            </div>
          {/if}
        </div>
      </div>
      <p class="tiny mute legend">
        Полоса — проект от начала до срока, тонкая полоска — карточка со сроком, зелёная точка —
        дело, жёлтая — событие. Красный контур — проект пересекается с другим по времени.
      </p>
    </div>

    {#if model.overlaps.length > 0 || reversed.length > 0}
      <section class="card col attention">
        <div class="row-between">
          <strong>Требует внимания</strong>
          <span class="chip">{model.overlaps.length + reversed.length}</span>
        </div>
        {#each model.overlaps as overlap (overlap.id)}
          <p class="small">
            «{overlap.a}» и «{overlap.b}» идут одновременно {overlap.days}
            {pluralDays(overlap.days)}: ресурсы делятся между двумя проектами.
          </p>
        {/each}
        {#each reversed as project (project.id)}
          <p class="small">
            У проекта «{project.title}» срок раньше начала — проверьте даты в редакторе.
          </p>
        {/each}
      </section>
    {/if}

    {#if model.sequence.length > 0}
      <section class="card col">
        <div class="row-between">
          <strong>Порядок проектов</strong>
          <span class="chip">{model.sequence.length}</span>
        </div>
        <p class="tiny mute">
          Проекты в порядке начала: видно, что идёт параллельно, а где есть свободное окно.
        </p>
        <ol class="order">
          {#each model.sequence as step, index (step.id)}
            <li class="order-row">
              <span class="num">{index + 1}</span>
              <div class="grow">
                <div class="row-between wrap">
                  <button class="linkish" onclick={() => openProject(step.id)}>{step.title}</button>
                  <span class="tiny mute">
                    {spanLabel(step.start, step.end)} · {step.days} {pluralDays(step.days)}
                  </span>
                </div>
                <div class="tiny" class:late={step.late}>
                  {#if step.late}
                    Срок прошёл, а проект ещё не завершён
                  {:else if step.gapAfter === null}
                    Последний проект в горизонте
                  {:else if step.gapAfter === 0}
                    Следующий проект начинается сразу
                  {:else}
                    Свободно {step.gapAfter} {pluralDays(step.gapAfter)} до следующего проекта
                  {/if}
                </div>
              </div>
            </li>
          {/each}
        </ol>
      </section>
    {/if}

    {#if model.unscheduled.length > 0}
      <section class="card col">
        <div class="row-between">
          <strong>Без даты</strong>
          <span class="chip">{model.unscheduled.length}</span>
        </div>
        <p class="tiny mute">
          Проекты без начала и срока и карточки «Надо» без срока. Поставьте даты — они встанут на
          ленту.
        </p>
        <div class="ideas">
          {#each model.unscheduled as item (`${item.kind}:${item.id}`)}
            <button
              class="idea"
              onclick={() => (item.projectId ? openProject(item.projectId) : router.go('/projects'))}
            >
              <span class="chip" class:chip-accent={item.kind === 'project'}>
                {item.kind === 'project' ? 'проект' : 'идея'}
              </span>
              <span class="grow">{item.title}</span>
              {#if item.kind === 'idea' && item.projectTitle}
                <span class="tiny mute">{item.projectTitle}</span>
              {/if}
            </button>
          {/each}
        </div>
      </section>
    {/if}
  {/if}
</div>

<style>
  .page {
    max-width: 1180px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .page-head {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
    flex-wrap: wrap;
  }

  .page-head h1 {
    margin: 0 0 4px;
    font-size: 1.3rem;
  }

  .page-head p {
    margin: 0;
    max-width: 62ch;
  }

  .filters {
    gap: 10px;
  }

  .toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    font-size: 0.85rem;
    color: var(--text-dim);
  }

  .toggle input {
    width: auto;
    margin: 0;
  }

  .timeline-card {
    padding: 10px 10px 8px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .scroll {
    overflow: auto;
    max-height: min(72vh, 640px);
    border: 1px solid var(--border-soft);
    border-radius: var(--radius-s);
    background: var(--bg-elev);
  }

  .timeline {
    --label-w: 220px;
    position: relative;
    min-width: calc(var(--label-w) + var(--track-w));
  }

  .head {
    position: sticky;
    top: 0;
    z-index: 3;
    display: grid;
    grid-template-columns: var(--label-w) var(--track-w);
    background: var(--bg-elev);
    border-bottom: 1px solid var(--border);
  }

  .label-cell {
    position: sticky;
    left: 0;
    z-index: 4;
    background: var(--bg-elev);
    border-right: 1px solid var(--border-soft);
    display: flex;
    align-items: flex-end;
    padding: 8px 10px;
    font-size: 0.72rem;
    color: var(--text-mute);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .scale-cell {
    display: flex;
    flex-direction: column;
  }

  .months,
  .days {
    display: flex;
  }

  .month {
    padding: 6px 8px;
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--text-dim);
    border-right: 1px solid var(--border-soft);
    border-bottom: 1px solid var(--border-soft);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .day {
    text-align: center;
    font-size: 0.66rem;
    color: var(--text-mute);
    border-right: 1px solid var(--border-soft);
    padding: 3px 0;
  }

  .day.weekend {
    background: color-mix(in srgb, var(--text-mute) 10%, transparent);
  }

  .day.today {
    color: var(--danger);
    font-weight: 700;
  }

  .row {
    display: grid;
    grid-template-columns: var(--label-w) var(--track-w);
    border-bottom: 1px solid var(--border-soft);
  }

  .row-label {
    position: sticky;
    left: 0;
    z-index: 2;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 2px;
    padding: 6px 10px;
    background: var(--bg-elev);
    border: none;
    border-right: 1px solid var(--border-soft);
    text-align: left;
    cursor: pointer;
  }

  .row-label:disabled {
    cursor: default;
    /* Браузер гасит цвет отключённой кнопки: строки «Дела» и «События»
       должны читаться так же, как проекты. */
    color: var(--text);
    opacity: 1;
  }

  .row-title {
    font-weight: 600;
    font-size: 0.86rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .track {
    position: relative;
    min-height: 100%;
  }

  .bar {
    position: absolute;
    border: none;
    padding: 0;
    background: var(--accent);
    color: #fff;
    border-radius: 999px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
    overflow: hidden;
    cursor: pointer;
    z-index: 1;
  }

  .bar:hover {
    filter: brightness(1.12);
    z-index: 2;
  }

  .bar-project {
    top: 4px;
    height: 22px;
    display: flex;
    align-items: center;
    padding: 0 8px;
  }

  .bar-card {
    top: 34px;
    height: 9px;
    background: color-mix(in srgb, var(--accent) 58%, var(--bg-elev));
  }

  .bar-card.bar-done {
    background: color-mix(in srgb, var(--ok) 60%, var(--bg-elev));
  }

  .bar-task {
    top: 11px;
    height: 12px;
    border-radius: 3px;
    background: var(--ok);
  }

  .bar-event {
    top: 11px;
    height: 12px;
    background: var(--warn);
  }

  .bar-done {
    opacity: 0.65;
  }

  .bar-overlap {
    outline: 2px solid var(--danger);
    outline-offset: 1px;
  }

  .bar-title {
    font-size: 0.75rem;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .today {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    background: var(--danger);
    opacity: 0.55;
    pointer-events: none;
    z-index: 2;
  }

  .today span {
    position: absolute;
    top: 2px;
    left: 3px;
    font-size: 0.62rem;
    color: var(--danger);
    background: var(--bg-elev);
    padding: 0 4px;
    border-radius: 4px;
    white-space: nowrap;
  }

  .legend {
    margin: 0;
    padding: 0 4px;
  }

  .attention {
    border-color: color-mix(in srgb, var(--danger) 45%, transparent);
  }

  .attention p {
    margin: 0;
    color: var(--danger);
  }

  .order {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .order-row {
    display: flex;
    gap: 10px;
    align-items: flex-start;
    padding: 8px 10px;
    border: 1px solid var(--border-soft);
    border-radius: var(--radius-s);
    background: var(--bg-elev-2);
  }

  .num {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 0.75rem;
    font-weight: 700;
    flex: none;
  }

  .linkish {
    border: none;
    background: none;
    padding: 0;
    color: var(--text);
    font-weight: 600;
    text-align: left;
  }

  .linkish:hover {
    color: var(--accent);
  }

  .late {
    color: var(--danger);
  }

  .ideas {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .idea {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    border: 1px dashed var(--border);
    border-radius: var(--radius-s);
    background: transparent;
    text-align: left;
  }

  .idea:hover {
    border-color: var(--accent);
  }

  @media (max-width: 720px) {
    .timeline {
      --label-w: 132px;
    }
  }
</style>