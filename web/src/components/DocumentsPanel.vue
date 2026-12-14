<template>
  <div class="panel">
    <div class="panelHead">
      <div class="panelTitle">{{ tt('Документы') }}</div>
      <span class="note">{{ tt('{active} · любые форматы до 50 МБ', { active: active.length }) }}</span>
      <div class="spacer" />
      <button v-if="archived.length" class="tdBtn compact" @click="showArchived = !showArchived">{{ showArchived ? tt('Скрыть архив') : tt('Архив ({archived})', { archived: archived.length }) }}</button>
      <button v-if="canUpload" class="tdBtn" @click="openUpload"><Icon id="upload-01" :size="15" /><span>{{ tt('Загрузить') }}</span></button>
    </div>
    <div class="panelBody">
      <div v-if="!shown.length" class="muted">{{ tt('Документов пока нет. Загрузите предложение, ответ сети или протокол встречи — файлы хранятся как есть.') }}</div>
      <div v-else class="miniWrap">
        <table class="miniTable">
          <thead><tr><th>{{ tt('Документ') }}</th><th style="width: 150px">{{ tt('Загрузил') }}</th><th style="width: 72px"></th></tr></thead>
          <tbody>
            <!-- Документ открывается кликом по строке: PDF, картинки и книги Excel — просмотр, остальное — скачивание. Действия — значки справа. -->
            <tr v-for="d in shown" :key="d.id" class="docRow" :class="{ inactive: d.archived_at }" tabindex="0"
                @click="openDoc(d)" @keydown.enter.prevent="openDoc(d)">
              <td>
                <div class="docName" :title="d.file_name">{{ d.file_name }}</div>
                <div class="cellSub">{{ DOC_KIND[d.kind] }} · {{ fmtSize(d.size) }}<template v-if="d.versions.length">{{ ' ' }}{{ tt('· версия {p0}', { p0: d.versions.join(', ') }) }}</template><template v-if="d.comment"> · {{ d.comment }}</template></div>
                <div v-if="d.archived_at" class="cellSub" style="color: var(--red)">{{ tt('В архиве: {archive_reason}', { archive_reason: d.archive_reason }) }}</div>
              </td>
              <td>{{ d.uploaded_by_name }}<div class="cellSub">{{ fmtTime(d.uploaded_at) }}</div></td>
              <td class="actionCell" @click.stop>
                <a class="iconBtn" :href="fileUrl(d, false)" download :aria-label="tt('Скачать {file_name}', { file_name: d.file_name })"><Icon id="download-01" :size="16" /><q-tooltip>{{ tt('Скачать') }}</q-tooltip></a>
                <button v-if="canUpload && !d.archived_at" class="iconBtn" :aria-label="tt('Ещё: {file_name}', { file_name: d.file_name })"><Icon id="dots-vertical" :size="16" />
                  <q-menu anchor="bottom right" self="top right"><q-list dense style="min-width: 170px">
                    <q-item v-close-popup clickable @click="archiveOf = d; reason = ''"><q-item-section>{{ tt('Убрать в архив') }}</q-item-section></q-item>
                  </q-list></q-menu>
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Загрузка -->
    <q-dialog v-if="uploadDlg" :model-value="true" persistent @hide="uploadDlg = false">
      <div class="q-card tdDialog narrow">
        <div class="dlgHead"><div><div class="dlgTitle">{{ tt('Загрузить документ') }}</div><div class="dlgSub">{{ tt('Файл сохраняется без изменений. Тип помогает понять историю переговоров.') }}</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" :aria-label="tt('Закрыть')"><Icon id="x-close" :size="18" /></button></div>
        <div class="dlgBody">
          <div class="formGrid">
            <div class="full">
              <label class="fieldLabel">{{ tt('Файл') }}<span class="req">*</span></label>
              <label class="dropZone" :class="{ has: file }">
                <input type="file" hidden @change="onPick" />
                <Icon id="upload-01" :size="18" />
                <span v-if="file"><b>{{ file.name }}</b> · {{ fmtSize(file.size) }}</span>
                <span v-else>{{ tt('Выберите файл: Excel, PDF, Word, скан, письмо…') }}</span>
              </label>
            </div>
            <div class="full"><label class="fieldLabel">{{ tt('Тип документа') }}<span class="req">*</span></label>
              <TdSelect v-model="kind" :options="kindOptions" style="width: 100%" :aria-label="tt('Тип документа')" /></div>
            <div class="full"><label class="fieldLabel" for="up-comment">{{ tt('Комментарий') }}</label>
              <q-input for="up-comment" v-model="docComment" outlined dense maxlength="1000" :aria-label="tt('Комментарий')" hide-bottom-space :placeholder="tt('Например, ответ сети от 12.11')" /></div>
          </div>
          <div v-if="uploadErr" class="formError" role="alert">{{ uploadErr }}</div>
        </div>
        <div class="dlgFoot"><button v-close-popup class="tdBtn">{{ tt('Отмена') }}</button>
          <button class="tdBtn primary" :disabled="uploading || !file" @click="doUpload"><q-spinner v-if="uploading" size="14px" /><span>{{ tt('Загрузить') }}</span></button></div>
      </div>
    </q-dialog>

    <!-- Архив -->
    <q-dialog v-if="archiveOf" :model-value="true" persistent @hide="archiveOf = null">
      <div class="q-card tdDialog narrow">
        <div class="dlgHead"><div><div class="dlgTitle">{{ tt('Убрать в архив') }}</div><div class="dlgSub">{{ tt('{file_name} останется в истории и в версиях, где он приложен, но не будет предлагаться для новых версий.', { file_name: archiveOf.file_name }) }}</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" :aria-label="tt('Закрыть')"><Icon id="x-close" :size="18" /></button></div>
        <div class="dlgBody">
          <label class="fieldLabel" for="ar-reason">{{ tt('Причина') }}<span class="req">*</span></label>
          <q-input for="ar-reason" v-model="reason" outlined dense maxlength="1000" :aria-label="tt('Причина')" hide-bottom-space autofocus />
          <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
        </div>
        <div class="dlgFoot"><button v-close-popup class="tdBtn">{{ tt('Отмена') }}</button>
          <button class="tdBtn primary" :disabled="busy || !reason.trim()" @click="doArchive">{{ tt('В архив') }}</button></div>
      </div>
    </q-dialog>

    <!-- Просмотр PDF, изображений и книг Excel -->
    <q-dialog v-if="preview" :model-value="true" maximized @hide="preview = null">
      <div class="q-card" style="display: flex; flex-direction: column; background: #fff">
        <div class="dlgHead"><div><div class="dlgTitle">{{ preview.file_name }}</div><div class="dlgSub">{{ DOC_KIND[preview.kind] }} · {{ fmtSize(preview.size) }}<template v-if="preview.sheet && !preview.previewable">{{ ' ' }}{{ tt('· только просмотр, значения на момент сохранения книги') }}</template></div></div>
          <div class="spacer" /><a class="tdBtn" :href="fileUrl(preview, false)" download><Icon id="download-01" :size="15" /><span>{{ tt('Скачать') }}</span></a>
          <button v-close-popup class="tdBtn"><Icon id="x-close" :size="15" /><span>{{ tt('Закрыть') }}</span></button></div>
        <SheetView v-if="preview.sheet && !preview.previewable" :path="`${base()}/campaigns/${campaignId}/documents/${preview.id}/sheet`" />
        <div v-else style="flex: 1; min-height: 0; background: var(--head); display: grid; place-items: center">
          <img v-if="preview.mime.startsWith('image/')" :src="fileUrl(preview, true)" :alt="preview.file_name" style="max-width: 100%; max-height: 100%; object-fit: contain" />
          <iframe v-else :src="fileUrl(preview, true)" :title="preview.file_name" style="width: 100%; height: 100%; border: 0" />
        </div>
      </div>
    </q-dialog>
  </div>
</template>

<script setup lang="ts">
import { tt } from '../i18n';
import { computed, ref } from 'vue';
import { useBackToClose } from '../backClose';
import { useQuasar } from 'quasar';
import { api } from '../api';
import { base } from '../store';
import { useCommand } from '../command';
import { DOC_KIND, fmtSize, fmtTime } from '../format';
import type { Doc } from '../types';
import Icon from './Icon.vue';
import TdSelect from './TdSelect.vue';
import SheetView from './SheetView.vue';

const props = defineProps<{ campaignId: string; documents: Doc[]; canUpload: boolean }>();
const emit = defineEmits<{ changed: [] }>();
const $q = useQuasar();
const { err, busy, run } = useCommand();
const showArchived = ref(false);
const preview = ref<Doc | null>(null);
// «Назад» в браузере закрывает просмотр и возвращает к кампании.
useBackToClose(computed(() => preview.value !== null), () => { preview.value = null; });
const archiveOf = ref<Doc | null>(null);
const reason = ref('');
const uploadDlg = ref(false);
const file = ref<File | null>(null);
const kind = ref('NETWORK_OFFER');
const docComment = ref('');
const uploading = ref(false);
const uploadErr = ref('');

const active = computed(() => props.documents.filter((d) => !d.archived_at));
const archived = computed(() => props.documents.filter((d) => d.archived_at));
const shown = computed(() => (showArchived.value ? props.documents : active.value));
const kindOptions = Object.entries(DOC_KIND).map(([value, label]) => ({ value, label }));
const fileUrl = (d: Doc, inline: boolean) => api.url(`${base()}/campaigns/${props.campaignId}/documents/${d.id}/file${inline ? '?inline=1' : ''}`);
// Клик по документу: PDF, картинки и книги Excel — просмотр в окне, остальное — скачивание.
function openDoc(d: Doc) {
  if (d.previewable || d.sheet) { preview.value = d; return; }
  const link = document.createElement('a');
  link.href = fileUrl(d, false); link.download = d.file_name; link.click();
}

function openUpload() {
  file.value = null; kind.value = 'NETWORK_OFFER'; docComment.value = ''; uploadErr.value = ''; uploadDlg.value = true;
}
function onPick(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0] ?? null;
  uploadErr.value = f && f.size > 50 * 1024 * 1024 ? tt('Файл больше 50 МБ. Сожмите его (например, сохраните PDF с меньшим качеством картинок) или разделите на части.') : '';
  file.value = uploadErr.value ? null : f;
}
async function doUpload() {
  if (!file.value) return;
  uploading.value = true;
  uploadErr.value = '';
  try {
    const form = new FormData();
    form.append('kind', kind.value);
    form.append('comment', docComment.value);
    form.append('file', file.value);
    const r = await api.upload<{ duplicate: boolean; existing?: { file_name: string; kind: string; uploaded_at: string } }>(`${base()}/campaigns/${props.campaignId}/documents`, form);
    if (r.data.duplicate) {
      // Файл с тем же содержимым уже есть: окно остаётся открытым, чтобы сразу выбрать другой файл.
      const ex = r.data.existing;
      uploadErr.value = tt('Этот файл уже есть в кампании{p0}. ', { p0: ex ? tt(': «{file_name}» ({p0}), загружен {p1}', { file_name: ex.file_name, p0: DOC_KIND[ex.kind] ?? ex.kind, p1: fmtTime(ex.uploaded_at) }) : '' })
        + tt('Повторно загружать его не нужно. Если это новая редакция — выберите исправленный файл: переименование не поможет, система сравнивает содержимое.');
      file.value = null;
      return;
    }
    uploadDlg.value = false;
    $q.notify({ type: 'positive', message: tt('Документ загружен') });
    emit('changed');
  } catch (e) {
    uploadErr.value = (e as Error).message;
  } finally {
    uploading.value = false;
  }
}
async function doArchive() {
  const r = await run(() => api.post(`${base()}/campaigns/${props.campaignId}/documents/${archiveOf.value!.id}/archive`, { reason: reason.value }));
  if (r) { archiveOf.value = null; emit('changed'); }
}
</script>

<style scoped>
.dropZone { display: flex; align-items: center; gap: 10px; padding: 14px; border: 1px dashed var(--control); border-radius: 8px; cursor: pointer; color: var(--muted); }
.dropZone:hover { background: var(--hover); }
.dropZone.has { border-style: solid; color: var(--text); }
.docRow { cursor: pointer; }
.docRow:hover td, .docRow:focus-visible td { background: var(--hover); }
.docRow:focus-visible { outline: none; }
/* Имя файла — не больше двух строк; длинное слово без пробелов переносится по символам, полное имя — в подсказке. */
.docName { font-weight: 500; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
a.iconBtn { text-decoration: none; }
</style>
