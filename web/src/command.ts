// Выполнение команды из диалога: ошибки поля, конфликт ревизии (412) с обновлением черновика.
import { tt } from './i18n';
import { nextTick, reactive, ref } from 'vue';
import { ApiError } from './api';

export function useCommand() {
  const err = reactive({ field: null as string | null, message: '', code: '', details: {} as Record<string, unknown> });
  const busy = ref(false);
  async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    if (busy.value) return undefined;
    err.field = null;
    err.message = '';
    err.code = '';
    err.details = {};
    busy.value = true;
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ApiError && e.status === 412 && e.code === 'STALE_REVISION') {
        err.message = e.details?.owner_changed ? tt('{message} Закройте окно и повторите.', { message: e.message }) : tt('Кампанию изменил другой пользователь. Закройте окно, обновите карточку и повторите.');
        err.details = e.details ?? {};
        err.code = e.code;
      } else if (e instanceof ApiError) {
        err.field = e.field;
        err.message = e.message;
        err.code = e.code;
        err.details = e.details ?? {};
      } else {
        err.message = (e as Error).message;
      }
      void revealError();
      return undefined;
    } finally {
      busy.value = false;
    }
  }
  /** Сбросить ошибку целиком (текст и подсветку поля) — при открытии окна, чтобы не тянуть ошибку прошлого окна. */
  function reset() { err.field = null; err.message = ''; err.code = ''; err.details = {}; }
  return { err, busy, run, reset };
}

/**
 * Ошибка команды часто выводится внизу длинного окна, вне видимой части: после нажатия кнопки кажется,
 * что ничего не произошло (замечание Сергея 09.12.2026). Прокручиваем к сообщению верхнего открытого окна
 * (или страницы) и коротко подсвечиваем его. Уже видимое сообщение не сдвигается.
 */
async function revealError() {
  await nextTick();
  const dialogs = document.querySelectorAll<HTMLElement>('.q-dialog');
  const scope: ParentNode = dialogs.length ? dialogs[dialogs.length - 1]! : document;
  const el = [...scope.querySelectorAll<HTMLElement>('.formError, [role="alert"]')]
    .find((x) => !x.closest('.q-notifications') && x.offsetParent !== null);
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  el.classList.remove('errorFlash');
  void el.offsetWidth;
  el.classList.add('errorFlash');
  setTimeout(() => el.classList.remove('errorFlash'), 2100);
}
