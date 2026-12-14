<template>
  <div class="panel">
    <div class="panelHead"><div class="panelTitle">{{ tt('Переписка') }}</div><div class="spacer" /><span v-if="items.length" class="note">{{ items.length }}</span></div>
    <div class="panelBody">
      <div v-if="!items.length" class="muted" style="margin-bottom: 10px">{{ tt('Обсуждение кампании с руководителями и согласующими. Упомяните коллегу через @ — он получит уведомление.') }}</div>
      <div ref="feed" class="feed">
        <div v-for="c in items" :key="c.id" class="msg" :class="{ mine: c.mine }">
          <div class="msgHead"><b>{{ c.author_name }}</b><time>{{ fmtTime(c.created_at) }}</time></div>
          <div class="msgBody"><template v-for="(part, i) in highlight(c.body, c.mentioned)" :key="i"><span v-if="part.m" class="mention">{{ part.t }}</span><template v-else>{{ part.t }}</template></template></div>
        </div>
      </div>
      <div class="composer">
        <!-- Упоминания подсвечены прямо в поле: под прозрачный текст поля подложен слой с тем же текстом,
             где «@Имя» окрашено (решение Сергея 09.12.2026). Поправили букву в имени — подсветка пропала: уведомление не уйдёт. -->
        <div v-show="composerParts.some((x) => x.m)" ref="mirror" class="mentionMirror" aria-hidden="true"><template v-for="(part, i) in composerParts" :key="i"><span v-if="part.m" class="mentionInput">{{ part.t }}</span><template v-else>{{ part.t }}</template></template>&#8203;</div>
        <q-input ref="inputRef" :class="{ hlActive: composerParts.some((x) => x.m) }" v-model="text" type="textarea" autogrow outlined dense maxlength="4000" hide-bottom-space :placeholder="tt('Написать… (@ — упомянуть)')" :aria-label="tt('Сообщение')"
          @update:model-value="onInput" @click="onInput(text)" @keydown.esc="mentionOpen = false" @keydown.enter.ctrl.prevent="send" @keydown.enter.meta.prevent="send" />
        <!-- Список участников открывается только по «@» (no-parent-event: не от клика в поле) — решение Сергея 09.12.2026. -->
        <q-menu v-model="mentionOpen" no-parent-event no-focus no-refocus fit :offset="[0, 4]">
          <q-list dense style="min-width: 220px">
            <q-item v-for="p in mentionOptions" :key="p.id" clickable @click="pickMention(p)"><q-item-section>{{ p.name }}</q-item-section></q-item>
            <q-item v-if="!mentionOptions.length"><q-item-section class="muted">{{ tt('Нет участников с таким именем') }}</q-item-section></q-item>
          </q-list>
        </q-menu>
        <div class="toolbar" style="margin-top: 6px">
          <span class="note">{{ tt('Ctrl + Enter — отправить') }}</span>
          <div class="spacer" />
          <button class="tdBtn primary" :disabled="busy || !text.trim()" @click="send">{{ tt('Отправить') }}</button>
        </div>
        <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { QInput } from 'quasar';
import { api } from '../api';
import { base } from '../store';
import { useCommand } from '../command';
import { fmtTime } from '../format';

const props = defineProps<{ campaignId: string }>();
interface Person { id: string; name: string }
interface Comment { id: string; body: string; created_at: string; author_name: string; mine: boolean; mentioned: Person[] }
const items = ref<Comment[]>([]);
const people = ref<Person[]>([]);
const text = ref('');
const mentioned = ref<Person[]>([]);
const mentionOpen = ref(false);
const inputRef = ref<QInput | null>(null);
const query = ref('');
const feed = ref<HTMLElement | null>(null);
const { err, busy, run } = useCommand();
// Совпадение по началу имени или фамилии: «@Ел» — Елена, но не Павел.
const mentionOptions = computed(() => {
  const q = query.value.toLowerCase();
  return people.value.filter((p) => !q || p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q))).slice(0, 8);
});

async function load() {
  const r = await api.get<{ items: Comment[]; participants: Person[] }>(`${base()}/campaigns/${props.campaignId}/comments`);
  items.value = r.items;
  people.value = r.participants;
  await nextTick();
  if (feed.value) feed.value.scrollTop = feed.value.scrollHeight;
}
// Позиция курсора в поле: «@» работает в любом месте текста, а не только в конце.
const caret = () => (inputRef.value?.getNativeElement() as HTMLTextAreaElement | undefined)?.selectionStart ?? text.value.length;
const MENTION_AT_CARET = /(?:^|\s)@([^\s@]{0,30})$/;
/** Открывает подсказку, если перед курсором стоит «@слово». */
function onInput(v: string | number | null) {
  void nextTick(() => {
    const s = String(v ?? '').slice(0, caret());
    const m = MENTION_AT_CARET.exec(s);
    query.value = m ? m[1]! : '';
    mentionOpen.value = Boolean(m);
  });
}
/** Заменяет «@начало имени» перед курсором на полное имя и ставит курсор после него. */
async function pickMention(p: Person) {
  const at = caret();
  const before = text.value.slice(0, at).replace(/@([^\s@]{0,30})$/, `@${p.name} `);
  text.value = before + text.value.slice(at);
  if (!mentioned.value.some((x) => x.id === p.id)) mentioned.value.push(p);
  mentionOpen.value = false;
  await nextTick();
  const el = inputRef.value?.getNativeElement() as HTMLTextAreaElement | undefined;
  if (el) { el.focus(); el.setSelectionRange(before.length, before.length); }
}
function highlight(body: string, ms: Person[]) {
  if (!ms.length) return [{ t: body, m: false }];
  const names = ms.map((m) => `@${m.name}`).sort((a, b) => b.length - a.length);
  const re = new RegExp(`(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'g');
  return body.split(re).filter(Boolean).map((t) => ({ t, m: names.includes(t) }));
}
async function send() {
  if (!text.value.trim()) return;
  const ids = mentioned.value.filter((p) => text.value.includes(`@${p.name}`)).map((p) => p.id);
  if (await run(() => api.post(`${base()}/campaigns/${props.campaignId}/comments`, { body: text.value, mention_ids: ids }))) {
    text.value = '';
    mentioned.value = [];
    await load();
  }
}
// Подсветка в поле ввода: слой повторяет текст поля с теми же шрифтом, отступами и переносами и лежит точно поверх него.
const mirror = ref<HTMLDivElement | null>(null);
const composerParts = computed(() => highlight(text.value, mentioned.value.filter((p) => text.value.includes(`@${p.name}`))));
const COPY = ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'boxSizing', 'textIndent', 'wordSpacing'] as const;
function syncMirror() {
  const ta = inputRef.value?.getNativeElement() as HTMLTextAreaElement | undefined;
  const m = mirror.value;
  if (!ta || !m) return;
  const cs = getComputedStyle(ta);
  for (const k of COPY) m.style[k] = cs[k];
  const box = (m.offsetParent as HTMLElement | null)?.getBoundingClientRect();
  const r = ta.getBoundingClientRect();
  if (box) { m.style.left = `${r.left - box.left}px`; m.style.top = `${r.top - box.top}px`; }
  m.style.width = `${ta.clientWidth}px`;
  m.style.height = `${ta.clientHeight}px`;
  m.scrollTop = ta.scrollTop;
}
let ro: ResizeObserver | null = null;
onMounted(async () => {
  await load();
  await nextTick();
  const ta = inputRef.value?.getNativeElement() as HTMLTextAreaElement | undefined;
  if (ta) { ro = new ResizeObserver(syncMirror); ro.observe(ta); ta.addEventListener('scroll', syncMirror); }
  syncMirror();
});
onBeforeUnmount(() => ro?.disconnect());
watch(text, () => nextTick(syncMirror));
watch(() => composerParts.value.some((x) => x.m), () => nextTick(syncMirror));
</script>

<style scoped>
.feed { display: grid; gap: 8px; max-height: 360px; overflow-y: auto; margin-bottom: 10px; }
.msg { padding: 8px 10px; border-radius: 8px; background: var(--subtle); }
.msg.mine { background: var(--purple-soft); }
.msgHead { display: flex; gap: 8px; align-items: baseline; font-size: 12px; }
.msgHead time { color: var(--muted); font-size: 11px; }
.msgBody { white-space: pre-wrap; color: var(--text); margin-top: 2px; }
.mention { color: var(--purple); font-weight: 600; }
.composer { position: relative; }
.mentionMirror { position: absolute; pointer-events: none; overflow: hidden; white-space: pre-wrap; overflow-wrap: break-word; word-break: normal; color: var(--text); z-index: 1; }
/* Не полужирным: другая ширина букв увела бы курсор от текста. */
.mentionInput { color: var(--purple); background: var(--purple-soft); border-radius: 3px; }
/* Пока есть упоминание, текст поля прозрачен — виден слой с подсветкой; курсор и выделение остаются от поля. */
.composer :deep(.hlActive textarea) { color: transparent; caret-color: var(--text); }
</style>
