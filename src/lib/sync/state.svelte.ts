import { SYNC_ENABLED } from './config';

export type SyncStatus = 'off' | 'signed-out' | 'syncing' | 'idle' | 'error' | 'offline';

export interface SyncUser {
  uid: string;
  email: string;
  name: string;
  photo: string;
}

/**
 * Состояние синхронизации для интерфейса.
 * `revision` увеличивается после применения чужих изменений — страницы
 * перечитывают данные, когда он меняется.
 */
class SyncStore {
  readonly available = SYNC_ENABLED;
  status = $state<SyncStatus>(SYNC_ENABLED ? 'signed-out' : 'off');
  user = $state<SyncUser | null>(null);
  auto = $state(true);
  pending = $state(0);
  lastSyncAt = $state(0);
  error = $state('');
  /** Подсказка «что делать» к текущей ошибке. */
  errorHint = $state('');
  /** Код ошибки Firebase (`permission-denied`, …) для адресных подсказок в UI. */
  errorCode = $state('');
  revision = $state(0);

  get signedIn(): boolean {
    return this.user !== null;
  }

  get statusLabel(): string {
    switch (this.status) {
      case 'off':
        return 'Синхронизация отключена';
      case 'signed-out':
        return 'Вход не выполнен';
      case 'syncing':
        return 'Синхронизация…';
      case 'idle':
        return 'Синхронизировано';
      case 'offline':
        return 'Нет сети — данные сохранены локально';
      case 'error':
        return 'Ошибка синхронизации';
    }
  }
}

/** Слушатель смены пользователя: `true` — вход выполнен, `false` — выход. */
export type SyncUserListener = (signedIn: boolean) => void;

const userListeners = new Set<SyncUserListener>();

/**
 * Подписка на появление и потерю пользователя. Обычный `Set`, а не руны:
 * событие приходит из движка синхронизации, где реактивность не нужна.
 * Нужна push-клиенту: до входа план записать некуда, а после входа его
 * нужно собрать сразу, не дожидаясь получасового heartbeat.
 */
export function onSyncUser(listener: SyncUserListener): () => void {
  userListeners.add(listener);
  return () => {
    userListeners.delete(listener);
  };
}

/** Движок синхронизации вызывает после того, как `sync.user` изменился. */
export function notifySyncUser(): void {
  const signedIn = sync.user !== null;
  for (const listener of userListeners) {
    try {
      listener(signedIn);
    } catch {
      /* подписчик не должен ломать вход и синхронизацию */
    }
  }
}

export const sync = new SyncStore();
