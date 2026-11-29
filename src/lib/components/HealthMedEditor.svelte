<script lang="ts">
  import type { HealthMed } from '../db/db';
  import {
    HEALTH_MED_DOSE_MAX,
    HEALTH_MED_NAME_MAX,
    HEALTH_SLOTS,
    normalizeHealthDose,
    normalizeHealthSlot,
    type HealthSlot
  } from '../utils/health';

  export interface HealthMedFormValue {
    name: string;
    doseMg: number;
    slot: HealthSlot;
    active: boolean;
  }

  let {
    open,
    med = null,
    onSave,
    onClose,
    onDelete
  }: {
    open: boolean;
    med?: HealthMed | null;
    onSave: (value: HealthMedFormValue) => void;
    onClose: () => void;
    onDelete?: () => void;
  } = $props();

  let form = $state<HealthMedFormValue>({
    name: '',
    doseMg: 0,
    slot: 'morning',
    active: true
  });
  let error = $state('');
  let hydratedFor = '';

  // Перезаполняем форму при открытии на другое лекарство, но не на каждый клик.
  $effect(() => {
    if (!open) {
      hydratedFor = '';
      return;
    }
    const key = med?.id ?? 'new';
    if (key === hydratedFor) return;
    hydratedFor = key;
    error = '';
    form = med
      ? {
          name: med.name,
          doseMg: med.doseMg,
          slot: normalizeHealthSlot(med.slot),
          active: med.active
        }
      : { name: '', doseMg: 0, slot: 'morning', active: true };
  });

  function submit(): void {
    const name = form.name.trim();
    if (!name) {
      error = 'Введите название лекарства';
      return;
    }
    error = '';
    onSave({
      name,
      doseMg: normalizeHealthDose(form.doseMg),
      slot: form.slot,
      active: form.active
    });
  }
</script>

{#if open}
  <div
    class="overlay"
    role="presentation"
    onclick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
  >
    <div class="sheet card" role="dialog" aria-modal="true" aria-label="Лекарство">
      <header class="row-between">
        <h2>{med ? 'Лекарство' : 'Новое лекарство'}</h2>
        <button class="btn btn-sm btn-ghost" onclick={onClose} aria-label="Закрыть">✕</button>
      </header>

      <form
        class="col"
        onsubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label for="med-name">Название</label>
        <input
          id="med-name"
          bind:value={form.name}
          maxlength={HEALTH_MED_NAME_MAX}
          placeholder="Например, магний или витамин D"
        />

        <div class="grid2">
          <div class="col">
            <label for="med-dose">Доза, мг (необязательно)</label>
            <input
              id="med-dose"
              type="number"
              min="0"
              max={HEALTH_MED_DOSE_MAX}
              step="0.1"
              bind:value={form.doseMg}
              placeholder="0"
            />
          </div>
          <div class="col">
            <span class="label-text">Когда принимать</span>
            <div class="slots">
              {#each HEALTH_SLOTS as slot (slot.id)}
                <button
                  type="button"
                  class="slot"
                  class:on={form.slot === slot.id}
                  aria-pressed={form.slot === slot.id}
                  onclick={() => (form.slot = slot.id)}
                >
                  {slot.label}
                </button>
              {/each}
            </div>
          </div>
        </div>

        <label class="check">
          <input type="checkbox" bind:checked={form.active} />
          <span>Активное — показывать в отметках дня</span>
        </label>

        {#if error}<div class="err">{error}</div>{/if}

        <div class="row-between">
          <div class="row" style="gap: 6px">
            <button type="submit" class="btn btn-primary">Сохранить</button>
            <button type="button" class="btn" onclick={onClose}>Отмена</button>
          </div>
          {#if med && onDelete}
            <button type="button" class="btn btn-danger btn-sm" onclick={onDelete}>Удалить</button>
          {/if}
        </div>
      </form>
    </div>
  </div>
{/if}

<style>
  .overlay {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.45);
    display: grid;
    place-items: center;
    padding: calc(16px + var(--safe-top)) calc(16px + var(--safe-right))
      calc(16px + var(--safe-bottom)) calc(16px + var(--safe-left));
    z-index: 100;
  }

  .sheet {
    width: min(580px, 100%);
    max-height: calc(100vh - 32px);
    max-height: calc(100dvh - 32px - var(--safe-top) - var(--safe-bottom));
    overflow-y: auto;
    padding: 18px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    background: var(--bg-elev);
  }

  h2 {
    margin: 0;
    font-size: 1.1rem;
  }

  .grid2 {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr);
    gap: 12px;
  }

  .label-text {
    font-size: 0.86rem;
    color: var(--text-dim);
    margin-bottom: 6px;
  }

  .slots {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .slot {
    padding: 8px 9px;
    border-radius: var(--radius-s);
    border: 1px solid var(--border-soft);
    background: var(--bg-elev-2);
    color: var(--text-dim);
    font-size: 0.82rem;
    font-weight: 550;
  }

  .slot.on {
    background: var(--accent-soft);
    border-color: transparent;
    color: var(--accent);
  }

  .check {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    color: var(--text-dim);
    font-size: 0.9rem;
  }

  .check input {
    width: auto;
  }

  .err {
    background: color-mix(in srgb, var(--danger) 12%, transparent);
    border: 1px solid color-mix(in srgb, var(--danger) 40%, transparent);
    color: var(--danger);
    border-radius: var(--radius-s);
    padding: 8px 12px;
    font-size: 0.86rem;
  }

  @media (max-width: 560px) {
    .grid2 {
      grid-template-columns: 1fr;
    }
  }
</style>
