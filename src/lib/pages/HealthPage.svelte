<script lang="ts">
  import HealthMedEditor, { type HealthMedFormValue } from '../components/HealthMedEditor.svelte';
  import {
    addHealthMed,
    allHealthDays,
    allHealthMeds,
    removeHealthDay,
    removeHealthMed,
    saveHealthDay,
    toggleHealthSlot,
    updateHealthMed,
    type HealthDay,
    type HealthMed
  } from '../db/db';
  import { sync } from '../sync/state.svelte';
  import { toasts } from '../stores/toast.svelte';
  import { formatDateHuman, formatDateRu, todayIso } from '../utils/planner';
  import {
    HEALTH_SLOTS,
    HEALTH_STATES,
    HEALTH_STATE_LABELS,
    HEALTH_STATE_SHORT,
    healthDayFilled,
    healthDaySummary,
    healthMarksComplete,
    healthMedDoseLabel,
    healthMedsForSlot,
    healthMonthGrid,
    healthMonthTitle,
    healthSlotsTaken,
    healthStateLabel,
    healthStreak,
    healthTone,
    normalizeHealthMarks,
    shiftHealthMonth,
    type HealthSlot,
    type HealthState
  } from '../utils/health';

  const WEEKDAYS = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];

  let days = $state<HealthDay[]>([]);
  let meds = $state<HealthMed[]>([]);
  let loading = $state(true);
  let selected = $state(todayIso());
  let month = $state(todayIso().slice(0, 7));
  let medOpen = $state(false);
  let editingMed = $state<HealthMed | null>(null);

  const today = $derived(todayIso());
  const selectedDay = $derived(days.find((day) => day.date === selected) ?? null);
  const selectedMarks = $derived(normalizeHealthMarks(selectedDay?.marks));
  const calendar = $derived(healthMonthGrid(month));
  const dayByDate = $derived(new Map(days.map((day) => [day.date, day] as const)));
  const streak = $derived(healthStreak(days, today));
  const monthDays = $derived(
    days.filter((day) => day.date.startsWith(month) && healthDayFilled(day))
  );
  const activeMeds = $derived(meds.filter((med) => med.active));
  const takenSlots = $derived(healthSlotsTaken(selectedMarks));
  const allSlotsTaken = $derived(healthMarksComplete(selectedMarks));

  async function load(): Promise<void> {
    const [list, medList] = await Promise.all([allHealthDays(), allHealthMeds()]);
    days = list;
    meds = medList;
    loading = false;
  }

  $effect(() => {
    // revision — синхронизация принесла чужие изменения.
    sync.revision;
    void load();
  });

  function fail(e: unknown): void {
    toasts.error(e instanceof Error ? e.message : String(e));
  }

  function pickDay(date: string): void {
    selected = date;
    month = date.slice(0, 7);
  }

  function goToday(): void {
    selected = todayIso();
    month = selected.slice(0, 7);
  }

  function shiftMonth(delta: number): void {
    month = shiftHealthMonth(month, delta);
    selected = month === today.slice(0, 7) ? today : `${month}-01`;
  }

  /** Повторный клик по выбранному состоянию снимает отметку. */
  async function setState(state: HealthState): Promise<void> {
    try {
      await saveHealthDay(selected, {
        state: selectedDay?.state === state ? '' : state
      });
      await load();
    } catch (e) {
      fail(e);
    }
  }

  async function toggleSlot(slot: HealthSlot): Promise<void> {
    try {
      await toggleHealthSlot(selected, slot);
      await load();
    } catch (e) {
      fail(e);
    }
  }

  async function clearDay(): Promise<void> {
    if (!selectedDay && takenSlots === 0) return;
    if (!confirm(`Удалить отметки за ${formatDateHuman(selected)}?`)) return;
    try {
      await removeHealthDay(selected);
      await load();
      toasts.success('День очищен');
    } catch (e) {
      fail(e);
    }
  }

  function openNewMed(): void {
    editingMed = null;
    medOpen = true;
  }

  function openMed(med: HealthMed): void {
    editingMed = med;
    medOpen = true;
  }

  function closeMed(): void {
    medOpen = false;
    editingMed = null;
  }

  async function saveMed(value: HealthMedFormValue): Promise<void> {
    const isEdit = Boolean(editingMed);
    try {
      if (editingMed) await updateHealthMed(editingMed.id, value);
      else await addHealthMed(value);
      closeMed();
      await load();
      toasts.success(isEdit ? 'Лекарство обновлено' : 'Лекарство добавлено');
    } catch (e) {
      fail(e);
    }
  }

  async function deleteMed(): Promise<void> {
    if (!editingMed) return;
    if (!confirm(`Удалить лекарство «${editingMed.name}»?`)) return;
    try {
      await removeHealthMed(editingMed.id);
      closeMed();
      await load();
      toasts.success('Лекарство удалено');
    } catch (e) {
      fail(e);
    }
  }

  function slotLabel(value: string): string {
    return HEALTH_SLOTS.find((slot) => slot.id === value)?.label ?? 'Утро';
  }
</script>

<div class="page">
  <header class="page-head">
    <div>
      <h1>Здоровье</h1>
      <p class="muted small">
        Одна отметка состояния на день и приёмы по слотам. Записи хранятся локально и
        синхронизируются вместе с остальными данными.
      </p>
    </div>
    <div class="row wrap" style="gap: 8px">
      <button class="btn btn-sm" onclick={goToday}>Сегодня</button>
      <button class="btn btn-primary" onclick={openNewMed}>+ Лекарство</button>
    </div>
  </header>

  {#if loading}
    <p class="mute small">Загрузка…</p>
  {:else}
    <div class="stats">
      <div class="stat">
        <span class="mute tiny">Дней подряд</span>
        <strong>{streak}</strong>
      </div>
      <div class="stat">
        <span class="mute tiny">Заполнено в месяце</span>
        <strong>{monthDays.length}</strong>
      </div>
      <div class="stat">
        <span class="mute tiny">Активных лекарств</span>
        <strong>{activeMeds.length}</strong>
      </div>
    </div>

    <div class="layout">
      <section class="card calendar-card">
        <div class="row-between">
          <button class="btn btn-sm" onclick={() => shiftMonth(-1)} aria-label="Предыдущий месяц">
            ←
          </button>
          <strong class="month-title">{healthMonthTitle(month)}</strong>
          <button class="btn btn-sm" onclick={() => shiftMonth(1)} aria-label="Следующий месяц">
            →
          </button>
        </div>

        <div class="weekdays">
          {#each WEEKDAYS as label (label)}
            <span>{label}</span>
          {/each}
        </div>

        <div class="calendar">
          {#each calendar as cell (cell.date)}
            {@const entry = dayByDate.get(cell.date)}
            {@const state = entry?.state ?? ''}
            <button
              class="cell"
              class:outside={!cell.inMonth}
              class:today={cell.date === today}
              class:picked={cell.date === selected}
              class:filled={healthDayFilled(entry)}
              data-tone={healthTone(state)}
              onclick={() => pickDay(cell.date)}
              aria-label={`${cell.date}: ${entry ? healthDaySummary(entry) : 'день не отмечен'}`}
            >
              <span class="num">{Number(cell.date.slice(8, 10))}</span>
              {#if state}
                <span class="state-mark">{HEALTH_STATE_SHORT[state]}</span>
              {:else if healthSlotsTaken(entry?.marks) > 0}
                <span class="state-mark dots">•</span>
              {:else}
                <span class="state-mark"></span>
              {/if}
            </button>
          {/each}
        </div>

        <div class="legend tiny mute">
          <span><i class="legend-dot good"></i>подъём</span>
          <span><i class="legend-dot neutral"></i>норма</span>
          <span><i class="legend-dot bad"></i>спад</span>
        </div>
      </section>

      <section class="card day-card">
        <div class="row-between">
          <div>
            <strong>{selected === today ? 'Сегодня' : formatDateHuman(selected)}</strong>
            <div class="tiny mute">{formatDateRu(selected)}</div>
          </div>
          {#if selectedDay}
            <button class="btn btn-sm btn-danger" onclick={clearDay}>Очистить</button>
          {/if}
        </div>

        <div class="col" style="gap: 8px">
          <span class="label-text">Состояние</span>
          <div class="states">
            {#each HEALTH_STATES as state (state)}
              <button
                class="state-btn"
                class:on={selectedDay?.state === state}
                data-tone={healthTone(state)}
                aria-pressed={selectedDay?.state === state}
                onclick={() => setState(state)}
              >
                <span class="state-icon">{HEALTH_STATE_SHORT[state]}</span>
                <span>{HEALTH_STATE_LABELS[state]}</span>
              </button>
            {/each}
          </div>
          <p class="mute tiny hint">
            {selectedDay?.state
              ? `Сейчас: ${healthStateLabel(selectedDay.state)}. Нажмите ещё раз, чтобы снять отметку.`
              : 'Отметьте, как прошёл день. Повторный клик снимает отметку.'}
          </p>
        </div>

        <div class="divider"></div>

        <div class="col" style="gap: 8px">
          <div class="row-between">
            <span class="label-text">Приём лекарств</span>
            <span class="chip" class:chip-accent={allSlotsTaken}>
              {takenSlots} из {HEALTH_SLOTS.length}
            </span>
          </div>
          <div class="slots">
            {#each HEALTH_SLOTS as slot (slot.id)}
              {@const taken = selectedMarks[slot.id]}
              {@const own = healthMedsForSlot(meds, slot.id)}
              <button
                class="slot-card"
                class:on={taken}
                aria-pressed={taken}
                onclick={() => toggleSlot(slot.id)}
              >
                <span class="slot-check">{taken ? '✓' : ''}</span>
                <span class="slot-info">
                  <span class="slot-title">{slot.label}</span>
                  <span class="slot-meds">
                    {own.length > 0
                      ? own.map((med) => med.name).join(', ')
                      : 'Нет активных лекарств'}
                  </span>
                </span>
              </button>
            {/each}
          </div>
          <p class="mute tiny hint">
            Отметка ставится слоту, а не отдельному лекарству: справочник можно менять, история
            останется.
          </p>
        </div>
      </section>
    </div>

    <section class="card meds-card">
      <div class="row-between">
        <div>
          <strong>Лекарства</strong>
          <div class="tiny mute">Активные показываются в слотах выбранного дня.</div>
        </div>
        <button class="btn btn-sm" onclick={openNewMed}>+ Добавить</button>
      </div>

      {#if meds.length === 0}
        <p class="mute small empty">
          Справочник пуст. Добавьте лекарство — и его название появится в нужном слоте.
        </p>
      {:else}
        <ul class="med-list">
          {#each meds as med (med.id)}
            <li>
              <button class="med-row" class:off={!med.active} onclick={() => openMed(med)}>
                <span class="med-dot" class:on={med.active}></span>
                <span class="med-info">
                  <span class="med-name">{med.name}</span>
                  <span class="tiny mute">{healthMedDoseLabel(med)} · {slotLabel(med.slot)}</span>
                </span>
                <span class="chip" class:chip-accent={med.active}>
                  {med.active ? 'активно' : 'в архиве'}
                </span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {/if}
</div>

<HealthMedEditor
  open={medOpen}
  med={editingMed}
  onSave={saveMed}
  onClose={closeMed}
  onDelete={deleteMed}
/>

<style>
  .page {
    max-width: 1040px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .page-head {
    display: flex;
    gap: 12px;
    align-items: flex-start;
    justify-content: space-between;
    flex-wrap: wrap;
  }

  .page-head h1 {
    margin: 0 0 4px;
    font-size: 1.3rem;
  }

  .page-head p {
    margin: 0;
  }

  .stats {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px;
  }

  .stat {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 10px 14px;
    border-radius: var(--radius-m);
    background: var(--bg-elev);
    border: 1px solid var(--border-soft);
  }

  .stat strong {
    font-size: 1.35rem;
    line-height: 1.2;
  }

  .layout {
    display: grid;
    grid-template-columns: minmax(0, 1.08fr) minmax(0, 0.92fr);
    gap: 14px;
    align-items: start;
  }

  .calendar-card,
  .day-card {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .month-title {
    text-transform: capitalize;
  }

  .weekdays,
  .calendar {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 5px;
  }

  .weekdays span {
    text-align: center;
    font-size: 0.7rem;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    color: var(--text-mute);
  }

  .cell {
    min-height: 46px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1px;
    padding: 4px 2px;
    border-radius: var(--radius-s);
    border: 1px solid var(--border-soft);
    background: var(--bg-elev-2);
    color: var(--text-dim);
  }

  .cell:hover {
    filter: brightness(1.08);
  }

  .cell.outside {
    opacity: 0.38;
  }

  .cell.today {
    border-color: color-mix(in srgb, var(--accent) 45%, var(--border-soft));
  }

  .cell.picked {
    background: var(--accent-soft);
    border-color: transparent;
    color: var(--accent);
  }

  .cell.filled {
    border-color: color-mix(in srgb, var(--border) 75%, transparent);
  }

  .cell .num {
    font-size: 0.92rem;
    font-weight: 650;
    line-height: 1.1;
  }

  .cell[data-tone='good'] .state-mark {
    color: var(--ok);
  }

  .cell[data-tone='neutral'] .state-mark {
    color: var(--accent);
  }

  .cell[data-tone='bad'] .state-mark {
    color: var(--danger);
  }

  .state-mark {
    min-height: 12px;
    font-size: 0.66rem;
    font-weight: 700;
    line-height: 1;
  }

  .state-mark.dots {
    color: var(--text-mute);
  }

  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
  }

  .legend span {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  .legend-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
  }

  .legend-dot.good {
    background: var(--ok);
  }

  .legend-dot.neutral {
    background: var(--accent);
  }

  .legend-dot.bad {
    background: var(--danger);
  }

  .label-text {
    font-size: 0.86rem;
    color: var(--text-dim);
  }

  .states {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(88px, 1fr));
    gap: 6px;
  }

  .state-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    min-height: 38px;
    padding: 6px 4px;
    border-radius: var(--radius-s);
    border: 1px solid var(--border-soft);
    background: var(--bg-elev-2);
    color: var(--text-dim);
    font-size: 0.8rem;
    font-weight: 550;
  }

  .state-icon {
    font-weight: 750;
  }

  .state-btn.on[data-tone='good'] {
    background: color-mix(in srgb, var(--ok) 16%, transparent);
    border-color: transparent;
    color: var(--ok);
  }

  .state-btn.on[data-tone='neutral'] {
    background: var(--accent-soft);
    border-color: transparent;
    color: var(--accent);
  }

  .state-btn.on[data-tone='bad'] {
    background: color-mix(in srgb, var(--danger) 14%, transparent);
    border-color: transparent;
    color: var(--danger);
  }

  .slots {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
  }

  .slot-card {
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 9px 10px;
    border-radius: var(--radius-s);
    border: 1px solid var(--border-soft);
    background: var(--bg-elev-2);
    color: inherit;
    text-align: left;
  }

  .slot-card.on {
    border-color: transparent;
    background: color-mix(in srgb, var(--ok) 13%, transparent);
  }

  .slot-check {
    flex: 0 0 22px;
    width: 22px;
    height: 22px;
    display: grid;
    place-items: center;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: #fff;
    font-size: 0.78rem;
  }

  .slot-card.on .slot-check {
    background: var(--ok);
    border-color: transparent;
  }

  .slot-info {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }

  .slot-title {
    font-size: 0.85rem;
    font-weight: 600;
  }

  .slot-meds {
    font-size: 0.72rem;
    color: var(--text-mute);
    overflow-wrap: anywhere;
  }

  .hint {
    margin: 0;
  }

  .meds-card {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .med-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
  }

  .med-list li {
    border-bottom: 1px solid var(--border-soft);
  }

  .med-list li:last-child {
    border-bottom: none;
  }

  .med-row {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 9px 0;
    background: none;
    border: none;
    color: inherit;
    text-align: left;
  }

  .med-row.off {
    opacity: 0.62;
  }

  .med-dot {
    flex: 0 0 9px;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--text-mute);
  }

  .med-dot.on {
    background: var(--ok);
  }

  .med-info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .med-name {
    font-weight: 550;
  }

  @media (max-width: 760px) {
    /* minmax(0, 1fr): «1fr» тянется до min-content содержимого и может
       растянуть документ шире экрана телефона. */
    .layout {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  @media (max-width: 480px) {
    .stats {
      gap: 6px;
    }

    .stat {
      padding: 8px 10px;
    }

    .stat strong {
      font-size: 1.15rem;
    }

    .slots {
      grid-template-columns: minmax(0, 1fr);
    }

    .cell {
      min-height: 42px;
    }
  }
</style>
