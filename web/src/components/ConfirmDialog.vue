<template>
  <q-dialog ref="dialogRef" persistent @hide="onDialogHide">
    <div class="q-card tdDialog narrow">
      <div class="dlgHead"><div><div class="dlgTitle">{{ title }}</div></div>
        <div class="spacer" /><button class="iconBtn" :aria-label="tt('Закрыть')" @click="onDialogCancel"><Icon id="x-close" :size="18" /></button></div>
      <div class="dlgBody"><p v-for="(t, i) in lines" :key="i" class="confirmText">{{ t }}</p></div>
      <div class="dlgFoot">
        <button class="tdBtn" @click="onDialogCancel">{{ tt('Отмена') }}</button>
        <button class="tdBtn" :class="danger ? 'danger' : 'primary'" @click="onDialogOK">{{ ok }}</button>
      </div>
    </div>
  </q-dialog>
</template>

<script setup lang="ts">
// Подтверждение действия с последствиями — окно в стиле модуля (.narrow). Вызывается через confirmAction().
import { useDialogPluginComponent } from 'quasar';
import Icon from './Icon.vue';

defineProps<{ title: string; lines: string[]; ok: string; danger?: boolean }>();
defineEmits([...useDialogPluginComponent.emits]);
const { dialogRef, onDialogHide, onDialogOK, onDialogCancel } = useDialogPluginComponent();
</script>

<style scoped>
.confirmText { margin: 0 0 8px; font-size: 12px; line-height: 18px; color: var(--text); }
.confirmText:last-child { margin-bottom: 0; }
</style>
