import { onBeforeUnmount, watch, type Ref } from 'vue';

/**
 * Окно во весь экран выглядит как отдельная страница, и его закрывают кнопкой «Назад» браузера.
 * Пока окно открыто, в истории лежит своя запись: «Назад» закрывает окно, а не уводит со страницы.
 * Закрытие крестиком или кнопкой снимает эту запись, чтобы следующее «Назад» работало как обычно.
 */
export function useBackToClose(open: Ref<boolean>, close: () => void) {
  const KEY = 'kamOverlay';
  let pushed = false;
  const onPop = () => {
    if (!pushed) return;
    pushed = false;
    close();
  };
  watch(open, (v) => {
    if (v && !pushed) {
      history.pushState({ ...(history.state ?? {}), [KEY]: true }, '');
      pushed = true;
      window.addEventListener('popstate', onPop);
    } else if (!v && pushed) {
      pushed = false;
      window.removeEventListener('popstate', onPop);
      if (history.state?.[KEY]) history.back();
    }
    if (!v) window.removeEventListener('popstate', onPop);
  }, { immediate: true });
  onBeforeUnmount(() => {
    window.removeEventListener('popstate', onPop);
    if (pushed && history.state?.[KEY]) { pushed = false; history.back(); }
  });
}
