// Бренд по адресу публикации (ТЗ §13.3.1, решение Сергея 29.11.2026 по образцу MDM): основной адрес — TrueData /
// PharmaCheck, адреса из KAM_OMNI_HOST — OMNI Digital / DataTrade. Меняются только логотип, значок и названия;
// компания привязана к бренду и через чужой адрес не открывается.

export type BrandCode = 'TRUEDATA' | 'OMNI';
export const BRAND_CODES: BrandCode[] = ['TRUEDATA', 'OMNI'];

export interface Brand { code: BrandCode; company: string; product: string; title: string; logo: string; mark: string }

export const BRANDS: Record<BrandCode, Brand> = {
  TRUEDATA: { code: 'TRUEDATA', company: 'TrueData', product: 'PharmaCheck', title: 'PharmaCheck · Переговоры', logo: '/truedata-logo.png', mark: '/favicon.png' },
  OMNI: { code: 'OMNI', company: 'OMNI Digital', product: 'DataTrade', title: 'DataTrade · Переговоры', logo: '/brand/omni-logo.png', mark: '/brand/omni-mark.png' },
};

/** Адрес → бренд. Адреса OMNI Digital задаются на сервере (KAM_OMNI_HOST, через запятую); всё остальное — TrueData. */
export function brandForHost(host: string | undefined, omniHosts = (process.env.KAM_OMNI_HOST ?? '').split(',')): BrandCode {
  const h = (host ?? '').split(',')[0]!.trim().toLowerCase().replace(/:\d+$/, '');
  return h && omniHosts.map((x) => x.trim().toLowerCase()).filter(Boolean).includes(h) ? 'OMNI' : 'TRUEDATA';
}
