<template>
  <div>
    <div class="pageHead">
      <div style="flex: 1">
        <div class="pageTitle">{{ tt('Справочники цен') }}</div>
        <div class="note">{{ tt('Учётные цены SKU для расчёта оборота из упаковок. Основной справочник подставляется в новую кампанию; другой КАМ выбирает сам — согласующий видит пометку. Позже цены будут приходить из «Договоров».') }}</div>
      </div>
    </div>
    <PriceListSettings />
  </div>
</template>

<script setup lang="ts">
// ТЗ v0.3 (решение Сергея 11.12.2026): справочники цен — данные, отдельный пункт меню, а не вкладка настроек.
import { tt } from '../i18n';
import { onMounted } from 'vue';
import { announceTitle } from '../store';
import PriceListSettings from '../components/PriceListSettings.vue';
onMounted(() => announceTitle(tt('Справочники цен')));
</script>
