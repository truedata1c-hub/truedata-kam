<template>
  <div>
    <div class="pageHead">
      <div style="flex: 1">
        <div class="pageTitle">Справочники цен</div>
        <div class="note">Учётные цены SKU для расчёта оборота из упаковок. Основной справочник подставляется в новую кампанию; другой КАМ выбирает сам — согласующий видит пометку. Позже цены будут приходить из «Договоров».</div>
      </div>
    </div>
    <PriceListSettings />
  </div>
</template>

<script setup lang="ts">
// ТЗ v0.3 (решение Сергея 11.12.2026): справочники цен — данные, отдельный пункт меню, а не вкладка настроек.
import { onMounted } from 'vue';
import { announceTitle } from '../store';
import PriceListSettings from '../components/PriceListSettings.vue';
onMounted(() => announceTitle('Справочники цен'));
</script>
