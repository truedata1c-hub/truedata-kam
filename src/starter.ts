// Стартовый набор настроек новой компании (ТЗ §13.4): роли, типы кампаний и маршрут по умолчанию — тот же, что в демо,
// но без данных. Дальше администратор компании меняет их сам. Повторный вызов ничего не дублирует.

import { randomUUID } from 'node:crypto';
import type { Tx } from './db.js';

export const ROLES = [
  { key: 'kam', name: 'КАМ', description: 'Ведёт переговорные кампании по закреплённым сетям.', permissions: ['CAMPAIGN_EDIT', 'ANALYTICS'], scope: 'OWN' },
  { key: 'head', name: 'Руководитель КАМ', description: 'Руководит группой КАМ, согласует кампании подчинённых.', permissions: ['CAMPAIGN_EDIT', 'CAMPAIGN_EDIT_SUBORDINATES', 'APPROVE', 'ANALYTICS'], scope: 'SUBORDINATES' },
  { key: 'national', name: 'Национальный руководитель', description: 'Руководитель направления аптечных сетей.', permissions: ['CAMPAIGN_EDIT_SUBORDINATES', 'APPROVE', 'ANALYTICS'], scope: 'SUBORDINATES' },
  { key: 'cfo', name: 'Финансовый директор', description: 'Согласует крупные инвестиции в сети.', permissions: ['APPROVE', 'ANALYTICS'], scope: 'ALL' },
  { key: 'controller', name: 'Финансовый контролёр', description: 'Проверяет экономику разовых акций.', permissions: ['APPROVE', 'ANALYTICS'], scope: 'ALL' },
  { key: 'brand', name: 'Бренд-менеджер', description: 'Видит затраты и результаты по своим брендам.', permissions: ['ANALYTICS'], scope: 'BRANDS' },
  { key: 'admin', name: 'Администратор', description: 'Пользователи, роли, справочники и маршруты.', permissions: ['ADMIN'], scope: 'ALL' },
] as const;
export type RoleKey = (typeof ROLES)[number]['key'];

export const STARTER_TYPES = [
  { key: 'annual', name: 'Годовые условия', split: 'QUARTER', days: 30 },
  { key: 'extra', name: 'Дополнительные условия', split: 'QUARTER', days: 14 },
  { key: 'assort', name: 'Ассортиментное соглашение', split: 'QUARTER', days: 14 },
  { key: 'promo', name: 'Разовая акция', split: 'MONTH', days: 7 },
] as const;

export const DEFAULT_ROUTE = {
  name: 'По умолчанию',
  description: 'Для типов без отдельного правила: согласует руководитель КАМ.',
  steps: [{ title: 'Руководитель КАМ', assignee: { kind: 'MANAGER', level: 1 }, conditions: [], deadline_days: 3 }],
};

/** Роли по названию: существующая (не в архиве) или новая. */
export async function ensureRoles(tx: Pick<Tx, 'query'>, clientId: string): Promise<Record<RoleKey, string>> {
  const ids = {} as Record<RoleKey, string>;
  for (const role of ROLES) {
    const found = (await tx.query<{ id: string }>('select id from kam.business_role where client_id=$1 and name=$2 and not archived order by created_at limit 1',
      [clientId, role.name])).rows[0];
    ids[role.key] = found?.id ?? randomUUID();
    if (!found) {
      await tx.query('insert into kam.business_role(client_id, id, name, description, permissions, scope) values ($1,$2,$3,$4,$5,$6)',
        [clientId, ids[role.key], role.name, role.description, role.permissions, role.scope]);
    }
  }
  return ids;
}

/** Типы кампаний по названию: существующий или новый в конце списка. */
export async function ensureTypes(tx: Pick<Tx, 'query'>, clientId: string,
  types: readonly { key: string; name: string; split: string; days: number }[]): Promise<Record<string, string>> {
  const ids: Record<string, string> = {};
  let sort = Number((await tx.query<{ n: number }>('select coalesce(max(sort_order) + 1, 0)::int n from kam.campaign_type where client_id=$1', [clientId])).rows[0]!.n);
  for (const t of types) {
    const found = (await tx.query<{ id: string }>('select id from kam.campaign_type where client_id=$1 and lower(name)=lower($2) and not archived', [clientId, t.name])).rows[0];
    ids[t.key] = found?.id ?? randomUUID();
    if (!found) {
      await tx.query('insert into kam.campaign_type(client_id, id, name, period_split, control_days, sort_order, one_per_period) values ($1,$2,$3,$4,$5,$6,$7)',
        [clientId, ids[t.key], t.name, t.split, t.days, sort++, t.key === 'annual' || t.key === 'assort']);
    }
  }
  return ids;
}

/** Маршрут по умолчанию, если в компании его ещё нет. */
export async function ensureDefaultRoute(tx: Pick<Tx, 'query'>, clientId: string): Promise<void> {
  const has = (await tx.query('select 1 from kam.route_template where client_id=$1 and is_default and not archived', [clientId])).rowCount;
  if (has) return;
  await tx.query(
    `insert into kam.route_template(client_id, id, name, description, is_default, steps, tolerance_investment_pct, tolerance_turnover_pct) values ($1,$2,$3,$4,true,$5,0,0)`,
    [clientId, randomUUID(), DEFAULT_ROUTE.name, DEFAULT_ROUTE.description, JSON.stringify(DEFAULT_ROUTE.steps)]);
}

export async function applyStarter(tx: Pick<Tx, 'query'>, clientId: string): Promise<Record<RoleKey, string>> {
  const roles = await ensureRoles(tx, clientId);
  await ensureTypes(tx, clientId, STARTER_TYPES);
  await ensureDefaultRoute(tx, clientId);
  return roles;
}
