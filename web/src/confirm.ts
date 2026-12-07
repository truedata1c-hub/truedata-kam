// Подтверждение перед действием с последствиями (перенос используемой записи в архив и т. п.). true — пользователь согласился.
import { Dialog } from 'quasar';
import ConfirmDialog from './components/ConfirmDialog.vue';

export function confirmAction(o: { title: string; lines: string[]; ok: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    Dialog.create({ component: ConfirmDialog, componentProps: o }).onOk(() => resolve(true)).onCancel(() => resolve(false));
  });
}
