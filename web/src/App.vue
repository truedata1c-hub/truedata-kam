<template>
  <div v-if="booting" class="fixed-center"><q-spinner size="32px" color="primary" /></div>

  <LoginPage v-else-if="!state.me" @logged-in="boot" />

  <!-- Встроенный режим: модуль внутри страницы платформы, меню и профиль — платформенные. -->
  <div v-else-if="embedded" class="embedShell">
    <div v-if="state.me.impersonator" class="impBar" role="status">
      <Icon id="user-01" :size="15" />
      <span>{{ tt('Вы работаете как') }} <b>{{ state.me.display_name }}</b>{{ tt('. Действия записываются на сотрудника с пометкой «вошёл {display_name}».', { display_name: state.me.impersonator.display_name }) }}</span>
      <div class="spacer" />
      <button class="tdBtn compact" :disabled="stopping" @click="stopImpersonation">{{ tt('Вернуться к своей учётной записи') }}</button>
    </div>
    <div class="embedNav">
      <div class="tdTabs" role="tablist" :aria-label="tt('Разделы переговоров')">
        <button v-for="t in embedTabs" :key="t.page" role="tab" :class="{ active: t.active }" :aria-selected="t.active" :disabled="t.disabled" @click="go(t.page)">
          {{ t.label }}<q-tooltip v-if="t.disabled">{{ t.hint }}</q-tooltip>
        </button>
      </div>
      <div class="spacer" />
      <CurrencyToggle v-if="company" />
      <TdSelect v-if="state.me.companies.length > 1" :model-value="state.companyId" :options="companyOptions" :aria-label="tt('Компания')" @update:model-value="(v: unknown) => switchCompany(v as string)" />
      <NotificationBell v-if="company" />
    </div>
    <div v-if="adminPage" class="tdTabs" style="margin-bottom: 14px" role="tablist" :aria-label="tt('Настройки')">
      <button v-for="a in adminNav" :key="a.page" role="tab" :class="{ active: state.page === a.page }" @click="go(a.page)">{{ a.label }}</button>
    </div>
    <PageBody />
  </div>

  <div v-else class="appShell" :class="{ collapsed }">
    <aside class="sidebar">
      <div class="sidebarTop">
        <img v-if="!collapsed" class="logoImg" :src="state.brand.logo" :alt="state.brand.company" />
        <img v-else class="logoMark" :src="state.brand.mark" :alt="state.brand.company" />
        <button class="iconBtn collapseBtn" :aria-label="collapsed ? tt('Развернуть меню') : tt('Свернуть меню')" @click="toggleCollapsed">
          <Icon :id="collapsed ? 'chevron-right' : 'chevron-left'" :size="18" />
        </button>
      </div>
      <div class="productBlock">
        <div class="productName">{{ state.brand.product }}</div>
        <div class="productRule" />
        <Icon id="chevron-down" :size="15" />
      </div>

      <nav class="sideNav" :aria-label="tt('Разделы')">
        <!-- Блок основной системы: на демо-стенде активен только раздел «Переговоры». -->
        <div class="navItem disabled" aria-disabled="true"><Icon id="bar-chart-square-02" :size="15" /><span>{{ tt('Дашборды') }}</span><q-tooltip anchor="center right" self="center left">{{ tt('Раздел основной системы {product}', { product: state.brand.product }) }}</q-tooltip></div>
        <template v-if="company">
        <button class="navItem" :class="{ active: state.page === 'portfolio' || state.page === 'campaign' }" @click="go('portfolio')">
          <Icon id="layers-three-01" :size="15" /><span>{{ tt('Переговоры') }}</span>
          <q-tooltip v-if="collapsed" anchor="center right" self="center left">{{ tt('Переговоры') }}</q-tooltip>
        </button>
        <button v-if="state.ref?.planning" class="navItem sub" :class="{ active: state.page === 'planning' }" :aria-current="state.page === 'planning' ? 'page' : undefined" @click="go('planning')">
          <Icon id="calendar" :size="15" /><span>{{ tt('Планирование') }}</span>
          <q-tooltip v-if="collapsed" anchor="center right" self="center left">{{ tt('Планирование') }}</q-tooltip>
        </button>
        <button class="navItem sub" :class="{ active: state.page === 'decisions' }" :aria-current="state.page === 'decisions' ? 'page' : undefined" @click="go('decisions')">
          <Icon id="inbox-01" :size="15" /><span>{{ tt('Согласование') }}</span>
          <span v-if="state.pendingDecisions && !collapsed" class="navBadge">{{ state.pendingDecisions }}</span>
          <q-tooltip v-if="collapsed" anchor="center right" self="center left">{{ tt('Согласование') }}</q-tooltip>
        </button>
        <button v-if="can('ANALYTICS')" class="navItem sub" :class="{ active: state.page === 'analytics' }" :aria-current="state.page === 'analytics' ? 'page' : undefined" @click="go('analytics')">
          <Icon id="bar-chart-square-02" :size="15" /><span>{{ tt('Аналитика') }}</span>
          <q-tooltip v-if="collapsed" anchor="center right" self="center left">{{ tt('Аналитика') }}</q-tooltip>
        </button>
        <div v-for="n in platformNav" :key="n.label" class="navItem disabled" aria-disabled="true">
          <Icon :id="n.icon" :size="15" /><span>{{ n.label }}</span>
          <q-tooltip anchor="center right" self="center left">{{ tt('Раздел основной системы {product}', { product: state.brand.product }) }}</q-tooltip>
        </div>
        </template>

        <template v-if="state.me.platform_admin">
          <div class="navSection">TrueData</div>
          <button class="navItem" :class="{ active: state.page === 'companies' }" :aria-current="state.page === 'companies' ? 'page' : undefined" @click="go('companies')">
            <Icon id="building-07" :size="15" /><span>{{ tt('Компании') }}</span>
            <q-tooltip v-if="collapsed" anchor="center right" self="center left">{{ tt('Компании') }}</q-tooltip>
          </button>
        </template>
        <template v-if="isAdmin">
          <div class="navSection">{{ tt('Настройки переговоров') }}</div>
          <button v-for="a in adminNav" :key="a.page" class="navItem" :class="{ active: state.page === a.page }" :aria-current="state.page === a.page ? 'page' : undefined" @click="go(a.page)">
            <Icon :id="a.icon" :size="15" /><span>{{ a.label }}</span>
            <q-tooltip v-if="collapsed" anchor="center right" self="center left">{{ a.label }}</q-tooltip>
          </button>
        </template>
      </nav>
    </aside>

    <main class="content">
      <div v-if="state.me.impersonator" class="impBar" role="status">
        <Icon id="user-01" :size="15" />
        <span>{{ tt('Вы работаете как') }} <b>{{ state.me.display_name }}</b>{{ tt('. Действия записываются на сотрудника с пометкой «вошёл {display_name}».', { display_name: state.me.impersonator.display_name }) }}</span>
        <div class="spacer" />
        <button class="tdBtn compact" :disabled="stopping" @click="stopImpersonation">{{ tt('Вернуться к своей учётной записи') }}</button>
      </div>
      <header class="topbar">
        <div class="crumb">
          <button :aria-label="tt('К портфелю')" @click="go('portfolio')"><Icon id="home-02" :size="15" /></button>
          <span class="sep">›</span>
          <template v-if="state.page === 'companies'"><span class="crumbMid">TrueData</span><span class="sep crumbMid">›</span><strong>{{ tt('Компании') }}</strong></template>
          <template v-else-if="adminPage"><span class="crumbMid">{{ tt('Настройки переговоров') }}</span><span class="sep crumbMid">›</span><strong>{{ adminTitle }}</strong></template>
          <template v-else-if="state.page === 'campaign'">
            <button class="crumbMid" @click="go('portfolio')">{{ tt('Переговоры') }}</button><span class="sep crumbMid">›</span><strong>{{ crumbTitle || tt('Кампания') }}</strong>
          </template>
          <template v-else-if="sectionTitle">
            <button class="crumbMid" @click="go('portfolio')">{{ tt('Переговоры') }}</button><span class="sep crumbMid">›</span><strong>{{ sectionTitle }}</strong>
          </template>
          <strong v-else>{{ tt('Переговоры') }}</strong>
        </div>
        <div class="row items-center no-wrap" style="gap: 10px">
          <TdSelect v-if="state.me.companies.length > 1" :model-value="state.companyId" :options="companyOptions" :aria-label="tt('Компания')" @update:model-value="(v: unknown) => switchCompany(v as string)" />
          <span v-else-if="company" class="note">{{ company.name }}</span>
          <CurrencyToggle v-if="company" />
          <NotificationBell v-if="company" />
          <button class="avatar" :aria-label="tt('Профиль: {profileName}', { profileName: profileName })">
            {{ initials(profileName) }}
            <q-menu anchor="bottom right" self="top right" :offset="[0, 6]">
              <div style="min-width: 240px; padding: 12px 14px">
                <div style="font-weight: 600">{{ profileName }}</div>
                <div class="muted">{{ state.me.email }}</div>
                <div class="note" style="margin-top: 8px">{{ company?.name }}</div>
                <div class="muted">{{ company?.roles.join(', ') || tt('роли не назначены') }}</div>
              </div>
              <q-separator />
              <q-item v-if="state.me.via === 'PASSWORD' && !state.me.impersonator" v-close-popup clickable @click="pwdDlg = true">
                <q-item-section avatar style="min-width: 28px"><Icon id="lock-01" :size="16" /></q-item-section>
                <q-item-section>{{ tt('Сменить пароль') }}</q-item-section>
              </q-item>
              <q-item v-close-popup clickable @click="logout">
                <q-item-section avatar style="min-width: 28px"><Icon id="log-out-01" :size="16" /></q-item-section>
                <q-item-section>{{ tt('Выйти') }}</q-item-section>
              </q-item>
            </q-menu>
          </button>
        </div>
      </header>
      <div class="pageBody"><PageBody /></div>
    </main>
    <PasswordDialog v-if="pwdDlg || state.me.must_change_password" :forced="state.me.must_change_password" @close="pwdDlg = false" @changed="onPasswordChanged" />
  </div>
</template>

<script setup lang="ts">
import { tt } from './i18n';
import { computed, defineComponent, h, onBeforeUnmount, onMounted, ref, provide } from 'vue';
import { useQuasar } from 'quasar';
import { api, setUnauthorizedHandler } from './api';
import { state, company, embedded, isAdmin, can, loadBrand, reloadTo, resetWorkFilters, loadMe, loadRef, selectCompany, go, readRoute, refreshPending, type Page } from './store';
import { initials } from './format';
import LoginPage from './pages/LoginPage.vue';
import PortfolioPage from './pages/PortfolioPage.vue';
import CampaignPage from './pages/CampaignPage.vue';
import UsersPage from './pages/UsersPage.vue';
import RolesPage from './pages/RolesPage.vue';
import NetworksPage from './pages/NetworksPage.vue';
import BrandsPage from './pages/BrandsPage.vue';
import TypesPage from './pages/TypesPage.vue';
import AuditPage from './pages/AuditPage.vue';
import PriorPage from './pages/PriorPage.vue';
import PriceListsPage from './pages/PriceListsPage.vue';
import SettingsPage from './pages/SettingsPage.vue';
import MyDecisionsPage from './pages/MyDecisionsPage.vue';
import AnalyticsPage from './pages/AnalyticsPage.vue';
import RoutesPage from './pages/RoutesPage.vue';
import SubstitutionsPage from './pages/SubstitutionsPage.vue';
import CompaniesPage from './pages/CompaniesPage.vue';
import PasswordDialog from './components/PasswordDialog.vue';
import Icon from './components/Icon.vue';
import TdSelect from './components/TdSelect.vue';
import NotificationBell from './components/NotificationBell.vue';
import CurrencyToggle from './components/CurrencyToggle.vue';
import PlanningPage from './pages/PlanningPage.vue';

const $q = useQuasar();
const booting = ref(true);
const collapsed = ref(readCollapsed());
const crumbTitle = ref('');
provide('setCrumb', (t: string) => { crumbTitle.value = t; });

const platformNav = [
  { label: tt('Договоры'), icon: 'file-05' },
  { label: tt('Базовые отчеты'), icon: 'grid-01' },
  { label: tt('Мои отчеты'), icon: 'user-01' },
  { label: tt('Общие отчеты'), icon: 'users-01' },
];
const adminNav: { page: Page; label: string; icon: string }[] = [
  { page: 'users', label: tt('Пользователи'), icon: 'users-01' },
  { page: 'roles', label: tt('Роли'), icon: 'shield-tick' },
  { page: 'networks', label: tt('Сети и юрлица'), icon: 'building-07' },
  { page: 'brands', label: tt('Бренды и SKU'), icon: 'tag-01' },
  { page: 'types', label: tt('Типы кампаний'), icon: 'calendar' },
  { page: 'routes', label: tt('Маршруты согласования'), icon: 'git-merge' },
  { page: 'substitutions', label: tt('Замещения'), icon: 'users-01' },
  { page: 'prior', label: tt('Данные прошлого года'), icon: 'clock-rewind' },
  { page: 'prices', label: tt('Справочники цен'), icon: 'database-01' },
  { page: 'settings', label: tt('Настройки'), icon: 'grid-01' },
  { page: 'audit', label: tt('Журнал изменений'), icon: 'file-05' },
];
const adminPage = computed(() => adminNav.some((a) => a.page === state.page));
const adminTitle = computed(() => adminNav.find((a) => a.page === state.page)?.label ?? '');
// Подразделы «Переговоров»: в крошках то же название, что в меню (замечание Сергея 24.12.2026).
const SECTIONS: Partial<Record<Page, string>> = { planning: tt('Планирование'), decisions: tt('Согласование'), analytics: tt('Аналитика') };
const sectionTitle = computed(() => SECTIONS[state.page] ?? '');
const embedTabs = computed(() => [
  { page: 'portfolio' as Page, label: tt('Кампании'), active: state.page === 'portfolio' || state.page === 'campaign', disabled: false, hint: '' },
  ...(state.ref?.planning ? [{ page: 'planning' as Page, label: tt('Планирование'), active: state.page === 'planning', disabled: false, hint: '' }] : []),
  { page: 'decisions' as Page, label: state.pendingDecisions ? tt('Согласование · {pendingDecisions}', { pendingDecisions: state.pendingDecisions }) : tt('Согласование'), active: state.page === 'decisions', disabled: false, hint: '' },
  ...(can('ANALYTICS') ? [{ page: 'analytics' as Page, label: tt('Аналитика'), active: state.page === 'analytics', disabled: false, hint: '' }] : []),
  ...(isAdmin.value ? [{ page: 'users' as Page, label: tt('Настройки'), active: adminPage.value, disabled: false, hint: '' }] : []),
  ...(state.me?.platform_admin ? [{ page: 'companies' as Page, label: tt('Компании'), active: state.page === 'companies', disabled: false, hint: '' }] : []),
]);
const companyOptions = computed(() => (state.me?.companies ?? []).map((c) => ({ label: c.name, value: c.id })));
const profileName = computed(() => company.value?.display_name ?? state.me?.display_name ?? '');

// Страница по маршруту; ключ по компании пересоздаёт её при смене клиента.
const PageBody = defineComponent({
  setup() {
    return () => {
      if (state.page === 'companies' && state.me?.platform_admin) return h(CompaniesPage, { key: 'companies' });
      if (!company.value && state.me?.platform_admin) return h(CompaniesPage, { key: 'companies' });
      if (!company.value) return h('div', { class: 'panel emptyState' }, tt('У вашей учётной записи нет доступа ни к одной компании. Обратитесь к администратору.'));
      const key = `${state.companyId}:${state.page}:${state.campaignId ?? ''}`;
      const map: Partial<Record<Page, unknown>> = { portfolio: PortfolioPage, campaign: CampaignPage, users: UsersPage, roles: RolesPage, networks: NetworksPage, brands: BrandsPage, types: TypesPage, routes: RoutesPage, substitutions: SubstitutionsPage, decisions: MyDecisionsPage, analytics: AnalyticsPage, ...(state.ref?.planning ? { planning: PlanningPage } : {}), prior: PriorPage, prices: PriceListsPage, settings: SettingsPage, audit: AuditPage };
      const comp = map[state.page] ?? PortfolioPage;
      if (adminPage.value && !isAdmin.value) return h('div', { class: 'panel emptyState' }, tt('Раздел доступен администратору.'));
      return h(comp as any, { key, ...(state.page === 'campaign' ? { id: state.campaignId } : {}) });
    };
  },
});

setUnauthorizedHandler(() => {
  if (state.me) $q.notify({ type: 'warning', message: embedded ? tt('Сессия завершилась. Откройте раздел «Переговоры» заново.') : tt('Сессия завершилась. Войдите снова.') });
  state.me = null;
});

async function boot() {
  booting.value = true;
  try {
    await loadMe();
    await loadRef();
    readRoute();
    // Администратор TrueData без роли в компаниях сразу попадает в раздел «Компании».
    if (!state.companyId && state.me?.platform_admin) go('companies');
    void refreshPending();
  } catch {
    state.me = null;
  } finally {
    booting.value = false;
  }
}

async function switchCompany(id: string) {
  selectCompany(id);
  await loadRef();
  void refreshPending();
  go('portfolio');
}

const pwdDlg = ref(false);
async function onPasswordChanged() {
  pwdDlg.value = false;
  await loadMe();
}

// Возврат из режима «от имени»: полная перезагрузка, чтобы не осталось данных сотрудника; если своя сессия истекла — вход заново.
const stopping = ref(false);
async function stopImpersonation() {
  stopping.value = true;
  try {
    const r = await api.post<{ relogin: boolean; client_id: string | null }>('/auth/impersonation/stop', {});
    resetWorkFilters();
    reloadTo(r.data.relogin ? '/' : `/?client=${r.data.client_id ?? ''}#/admin/users`);
  } catch { stopping.value = false; }
}

async function logout() {
  await api.post('/auth/logout', {}).catch(() => undefined);
  resetWorkFilters();
  state.me = null;
}

function readCollapsed() {
  try { return localStorage.getItem('kam.sidebar') === 'collapsed'; } catch { return false; }
}
function toggleCollapsed() {
  collapsed.value = !collapsed.value;
  try { localStorage.setItem('kam.sidebar', collapsed.value ? 'collapsed' : 'open'); } catch { /* удобство */ }
}

const onHash = () => { readRoute(); void refreshPending(); };
onMounted(() => { window.addEventListener('hashchange', onHash); void loadBrand(); void boot(); });
onBeforeUnmount(() => window.removeEventListener('hashchange', onHash));
</script>

<style>
.navItem.sub { padding-left: 22px; grid-template-columns: 15px 1fr auto; }
.navItem.sub:disabled { color: var(--faint); cursor: default; background: transparent; }
.navItem.sub:disabled .tdIcon { color: var(--icon-faint); }
.appShell.collapsed .navItem.sub { padding-left: 0; }
.crumb button.crumbMid { color: var(--muted); }
</style>
