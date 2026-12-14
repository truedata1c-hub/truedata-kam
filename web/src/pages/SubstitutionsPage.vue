<template>
  <div>
    <div class="pageHead"><div style="flex: 1"><div class="pageTitle">{{ tt('Замещения') }}</div>
      <div class="note">{{ tt('Кто кого замещает на время отсутствия. Сотрудник может назначить заместителя сам в разделе «Согласование».') }}</div></div></div>
    <SubstitutionsPanel admin />
  </div>
</template>

<script setup lang="ts">
import { tt } from '../i18n';
import { onMounted } from 'vue';
import { announceTitle } from '../store';
import SubstitutionsPanel from '../components/SubstitutionsPanel.vue';
onMounted(() => announceTitle(tt('Замещения')));
</script>
