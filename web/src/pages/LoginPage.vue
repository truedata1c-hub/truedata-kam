<template>
  <div class="loginWrap">
    <div class="panel loginCard">
      <!-- Логотип OMNI Digital вытянутый (6,3 : 1 против 3,6 : 1 у TrueData): ниже, чтобы ширина была сопоставимой. -->
      <img :src="state.brand.logo" :alt="state.brand.company" :style="{ height: state.brand.code === 'OMNI' ? '22px' : '34px', display: 'block', marginBottom: state.brand.code === 'OMNI' ? '26px' : '22px' }" />
      <div class="pageTitle">{{ state.brand.title }}</div>
      <div class="note" style="margin-bottom: 20px">{{ tt('Переговорные кампании с аптечными сетями') }}</div>
      <form @submit.prevent="submit">
        <label class="fieldLabel" for="login-email">{{ tt('Электронная почта') }}</label>
        <q-input id="login-email" v-model="email" for="login-email" type="email" autocomplete="username" outlined dense autofocus hide-bottom-space :aria-label="tt('Электронная почта')" />
        <label class="fieldLabel" for="login-password" style="margin-top: 14px">{{ tt('Пароль') }}</label>
        <q-input id="login-password" v-model="password" for="login-password" type="password" autocomplete="current-password" outlined dense hide-bottom-space :aria-label="tt('Пароль')" />
        <div v-if="error" class="formError" role="alert">{{ error }}</div>
        <button type="submit" class="tdBtn primary block" style="margin-top: 20px" :disabled="loading || !email || !password">
          <q-spinner v-if="loading" size="14px" />
          <span>{{ tt('Войти') }}</span>
        </button>
      </form>
    </div>
  </div>
</template>

<script setup lang="ts">
import { tt } from '../i18n';
import { ref } from 'vue';
import { api, ApiError } from '../api';
import { resetWorkFilters, state } from '../store';

const emit = defineEmits<{ 'logged-in': [] }>();
const email = ref('');
const password = ref('');
const error = ref('');
const loading = ref(false);

async function submit() {
  error.value = '';
  loading.value = true;
  try {
    await api.post('/auth/login', { email: email.value.trim(), password: password.value });
    resetWorkFilters();
    password.value = '';
    emit('logged-in');
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : tt('Не удалось войти.');
  } finally {
    loading.value = false;
  }
}
</script>
