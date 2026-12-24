// Типы ответов API, общие для страниц и диалогов.

export interface StageDocRef { id: string; file_name: string; kind: string; mime: string; at: string; version: number | null }
export interface Campaign {
  confirmation: StageDocRef | null; final_terms: StageDocRef | null;
  /** «Не начата»: на переговорах, но нет ни версии, ни документов, ни встреч (признак по данным, 08.12.2026). */
  not_started: boolean;
  /** Передача в «Договоры» (§6.5): адрес мастера — только ответственному КАМу; связь с договором основной системы. */
  transfer_url: string | null;
  contract: { id: string; contract_id: string; contract_number: string; contract_url: string; linked_at: string; file_name: string } | null;
  id: string; number: number; title: string; stage: string; cancel_reason: string | null; period_from: string; period_to: string; control_date: string; overdue: boolean;
  network: { id: string; name: string; regions: string[] }; type: { id: string; name: string; period_split: string }; owner: { id: string | null; name: string };
  legal_entities: { id: string; inn: string; name: string; active: boolean; selected: boolean }[];
  events: { id: string; kind: string; from_stage: string | null; to_stage: string | null; comment: string | null; payload: any; at: string; actor_name: string | null }[];
  actions: string[];
  /** Цель переговоров (24.12.2026), необязательная. */
  goal?: string | null;
  /** ТЗ v0.3: профиль предложения, с которым создана кампания, и справочник цен (не основной — пометка согласующему). */
  offer_profile?: OfferProfile;
  price_list?: PriceListRef | null;
  /** ТЗ v0.3, этап 4: связь с базовой кампанией и итог по сети вместе с ней. */
  link?: CampaignLink; network_totals?: NetworkTotals | null;
}
export interface CampaignRef { id: string; number: number; title: string; stage: string; stage_label: string }
export interface CampaignLink {
  link_mode: 'STANDALONE' | 'ADDS' | 'REVISES'; revise_from: string | null;
  base: (CampaignRef & { type: string }) | null; linked: (CampaignRef & { mode: 'ADDS' | 'REVISES'; revise_from: string | null })[];
}
export interface NetworkTotals {
  mode: 'ADDS' | 'REVISES';
  before: Money & { roi: number | null }; after: Money & { roi: number | null }; own: (Money & { roi: number | null }) | null; replaced: (Money & { roi: number | null }) | null;
}

export interface OfferProfile { rows: 'BRAND' | 'SKU'; volume: 'MONEY' | 'QTY'; invest: 'MONEY' | 'PCT' }
export interface PriceListRef { id: string; name: string; is_main: boolean }
export const isDefaultProfile = (p: OfferProfile | undefined | null) => !p || (p.rows === 'BRAND' && p.volume === 'MONEY' && p.invest === 'MONEY');

export interface Role { id: string; name: string; description: string; permissions: string[]; scope: string; archived: boolean; users: number }

export interface User {
  id: string; email: string; display_name: string; disabled: boolean; active: boolean; last_login_at: string | null; must_change_password: boolean;
  has_password: boolean; sso: boolean; role_ids: string[]; brand_ids: string[]; me: boolean;
  manager: { id: string; manager_id: string; name: string; from: string } | null;
  assignments: { id: string; network_id: string; network_name: string; from: string; to: string | null }[];
}

export interface Network {
  id: string; name: string; regions: string[]; group_id: string | null; group_name: string | null; archived: boolean; campaigns: number;
  legal_entities: { id: string; inn: string; name: string; active: boolean }[];
  kams: { user_id: string; name: string }[];
}

export interface Period { key: string; label: string; from: string; to: string }
export interface PriorView { plan_investment: number | null; fact_investment: number | null; plan_turnover: number | null; fact_turnover: number | null; plan_roi: number | null; fact_roi: number | null; execution_pct: number | null }
export interface Money { investment: number; turnover: number }
export interface VersionBrand {
  brand_id: string | null; name: string; note: string | null; cells: Record<string, Money>;
  total: Money & { roi: number | null; qty?: number | null }; previous: Money | null; prior: PriorView | null; period_prior: Record<string, PriorView | null> | null; highlights: string[];
  /** ТЗ v0.3: разбивка бренда по SKU (строки по SKU); упаковки и процент инвестиций, если введены так. */
  skus?: VersionSku[];
  /** Дополнение: базовая вместе с дополнением — с ней сравнивается прошлый год. */
  compare?: Money | null;
  /** SKU бренда с фактом прошлого года, которых нет в версии (v0.8.10). */
  missing_skus?: { count: number; names: string[]; prior: PriorSkuView | null; period_prior?: Record<string, PriorSkuView | null> | null } | null;
}
export type PriorSkuView = PriorView & { plan_qty: number | null; fact_qty: number | null; execution_qty_pct: number | null };
export type PositionMoney = Money & { qty?: number | null; invest_pct?: number | null };
export interface VersionSku {
  sku_id: string; name: string; code: string | null; price: number | null; cells: Record<string, PositionMoney>;
  total: Money & { roi: number | null; qty: number | null; invest_pct: number | null };
  prior?: PriorSkuView | null;
  /** Факт прошлого года по кварталам (v0.9.3), ключ — период версии. */
  period_prior?: Record<string, PriorSkuView | null> | null;
}
export interface Version {
  number: number; latest: number; created_at: string; author: string; periods: Period[]; justification: string; comment: string; side?: 'OUR' | 'NETWORK';
  documents: { id: string; kind: string; file_name: string; archived_at: string | null }[];
  brands: VersionBrand[];
  totals: Money & { roi: number | null; previous: Money | null; prior: PriorView | null; highlights: string[]; compare?: Money | null };
  /** Дополнение: номер базовой, вместе с которой идёт сравнение с прошлым годом. */
  compare_with?: { number: number } | null;
  prior_label: string; brand_limited: boolean;
  thresholds: Thresholds;
  profile?: OfferProfile; price_list?: PriceListRef | null;
  /** Бренды с фактом прошлого года, которых нет в версии: строка «Нет в предложении», чтобы итог факта сходился. */
  prior_missing: { count: number; names: string[]; prior: PriorView | null; period_prior: Record<string, PriorView | null> | null } | null;
}
export interface VersionChanges {
  investment_pct: number | null; turnover_pct: number | null; roi_from: number | null; roi_to: number | null;
  added: string[]; removed: string[]; hidden_added: number; hidden_removed: number;
}
export interface VersionSummary { number: number; created_at: string; author: string; side?: 'OUR' | 'NETWORK'; investment: number; turnover: number; roi: number | null; comment: string; documents: number; brands: number;
  /** Первая версия кампании — сравнивать не с чем. */
  first: boolean;
  /** Отличия от предыдущей версии, посчитанные сервером. */
  changes: VersionChanges | null }
export interface Doc {
  id: string; kind: string; file_name: string; mime: string; size: number; stage: string; comment: string; uploaded_at: string; uploaded_by_name: string;
  archived_at: string | null; archive_reason: string | null; archived_by_name: string | null; versions: number[]; previewable: boolean;
  /** Книга Excel, которую можно посмотреть в окне (листы и строки). */
  sheet: boolean;
}
export interface Draft {
  periods: Period[]; base_number: number | null;
  cells: { brand_id: string; period_key: string; investment: number; turnover: number; sku_id?: string | null; qty?: number | null; invest_pct?: number | null }[];
  /** ТЗ v0.3: профиль кампании; SKU с ценой справочника кампании (строки по SKU); справочник цен. */
  profile?: OfferProfile; price_list?: PriceListRef | null; price_lists?: PriceListRef[]; campaign_price_list_id?: string | null; prior_sku?: Record<string, PriorSkuView>;
  skus?: { id: string; brand_id: string; brand: string; code: string | null; name: string; price: number | null }[];
  justification: string; prior: Record<string, PriorView | null>; prior_label: string;
  thresholds: Thresholds;
  /** Бренды в архиве, которые были в текущей версии или в данных прошлого года, — в редактор не подставлены. */
  archived_brands: { id: string; name: string; from_version: boolean }[];
  /** Факт прошлого года по брендам и кварталам (только для поквартальной разбивки) — основа «Распределить итог». */
  prior_periods: Record<string, Record<string, Money>> | null;
}

export interface RouteStepView {
  position: number; title: string; assignee_rule: string; condition_text: string; deadline_days: number;
  included: boolean; skip_reason: string | null; candidates: { id: string; name: string }[]; assign_note: string | null; error: string | null; at_submit: boolean;
}
export interface ApprovalStep {
  id: string; position: number; title: string; assignee_rule: string; condition_text: string; status: 'WAITING' | 'ACTIVE' | 'APPROVED' | 'REJECTED' | 'SKIPPED' | 'CANCELLED';
  skip_reason: string | null; assign_note: string | null; at_submit: boolean; deadline_days: number; activated_at: string | null; due_date: string | null; overdue: boolean;
  decided_at: string | null; decision_comment: string | null; decided_by_name: string | null; decided_for_name: string | null;
  candidate_users: { id: string; name: string }[]; deputies: { user: string; deputy: string; to: string }[];
}
export interface ApprovalRound {
  id: string; round: number; status: 'IN_PROGRESS' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN' | 'SUPERSEDED' | 'CANCELLED'; template_name: string;
  submitted_at: string; finished_at: string | null; submit_comment: string; submitted_by_name: string; version: number; version_side?: 'OUR' | 'NETWORK';
  investment: number; turnover: number; tolerance_investment_pct: number; tolerance_turnover_pct: number; steps: ApprovalStep[];
}
export interface ApprovalView {
  rounds: ApprovalRound[]; current: ApprovalRound | null; my_decision: { step_id: string; for_user: string | null } | null; can_withdraw: boolean;
  /** Своё согласование можно отменить, пока следующий шаг не решил. */
  can_revoke: { step: string; next: string } | null;
  preview: { template: { id: string; name: string; rule: string | null; tolerance_investment_pct: number; tolerance_turnover_pct: number } | null; steps: RouteStepView[]; version: number | null; problems: string[] } | null;
  /** Последний раунд закончился возвратом: кто отклонил, когда, комментарий; by_me — отклонил смотрящий. */
  returned: { version: number; by: string | null; for: string | null; at: string; comment: string | null; by_me: boolean; owner: string | null } | null;
  /** Смотрящий — тот, кто отправляет (ответственный КАМ): ему предпросмотр и кнопка отправки. */
  i_am_sender: boolean;
}
export type Assignee = { kind: 'MANAGER'; level: number } | { kind: 'ROLE'; role_id: string; scoped: boolean } | { kind: 'USER'; user_id: string };
export type Condition = { kind: 'INVESTMENT_GTE'; amount: number } | { kind: 'GROWTH_GTE'; pct: number } | { kind: 'ROI_BELOW_PRIOR' } | { kind: 'TYPE_IN' | 'NETWORK_IN' | 'GROUP_IN' | 'BRAND_IN'; ids: string[] };
export interface StepDef { title: string; assignee: Assignee; conditions: Condition[]; deadline_days: number; assignee_text?: string; conditions_text?: string[] }
export interface RouteTemplate { id: string; name: string; description: string; is_default: boolean; steps: StepDef[]; tolerance_investment_pct: number; tolerance_turnover_pct: number; revision: number; updated_at: string; in_progress: number }
export interface RouteRule { id?: string; priority?: number; template_id: string; campaign_type_id: string | null; network_group_id: string | null; type_name?: string | null; group_name?: string | null }

/** Правила сравнения с прошлым годом: включатель и порог у каждого правила. */
export interface Thresholds {
  investment_growth_on: boolean; investment_growth_pct: number;
  execution_below_on: boolean; execution_below_pct: number;
  roi_below_prior: boolean; roi_drop_pct: number;
}
