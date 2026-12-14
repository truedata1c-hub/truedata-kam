import { numberIntlLocale } from './numText';
// Показ значений ячеек Excel в просмотре книги: число по формату ячейки (разряды, знаки после запятой, %, ₽, «–» для нуля
// в финансовом формате), дата — ДД.ММ.ГГГГ. Полной поддержки форматов Excel нет и не нужно: важно не исказить число.

export interface PCell { v: string | number | boolean | null; t?: 'n' | 's' | 'd' | 'b' | 'e'; f?: string; x?: true }

export function colLetter(n: number): string {
  let s = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}

/** «_X» — отступ шириной символа X, «*X» — заполнение: на вид числа не влияют и знаком валюты не являются. */
const noSpacers = (sec: string) => sec.replace(/_./g, '').replace(/\*./g, '');
/** Скелет числа: без текста в кавычках, экранированных символов и цветов. */
const skeleton = (sec: string) => noSpacers(sec).replace(/"[^"]*"/g, '').replace(/\\./g, '').replace(/\[[^\]]*\]/g, '');

const group = (v: number, minD: number, maxD: number) =>
  v.toLocaleString(numberIntlLocale(), { minimumFractionDigits: minD, maximumFractionDigits: maxD });

export function numText(v: number, f?: string): string {
  // Общий формат: целые — с разрядами, дробные — до 4 знаков без хвостовых нулей.
  if (!f) return group(v, 0, Number.isInteger(v) ? 0 : 4);
  const secs = f.split(';');
  // Финансовый формат показывает ноль прочерком.
  if (v === 0 && secs[2] !== undefined && /"-"|\\-/.test(secs[2]) && !/0/.test(skeleton(secs[2]))) return '–';
  const sec = v < 0 && secs[1] !== undefined ? secs[1] : v === 0 && secs[2] !== undefined ? secs[2] : secs[0]!;
  const sk = skeleton(sec);
  if (!/[0#?]/.test(sk)) return group(v, 0, Number.isInteger(v) ? 0 : 4);
  const pct = sk.includes('%');
  const frac = /\.([0#?]+)/.exec(sk)?.[1] ?? '';
  const minD = (frac.match(/0/g) ?? []).length;
  let maxD = frac.length;
  const x = pct ? v * 100 : v;
  // Формат без дробной части при дробном значении (дробные упаковки): показываем дробь — важнее не исказить число.
  if (maxD === 0 && Math.abs(x - Math.round(x)) > 1e-9) maxD = 2;
  let s = group(Math.abs(x), minD, maxD);
  if (v < 0 && s !== group(0, minD, maxD)) s = `−${s}`;
  const cur = noSpacers(sec);
  if (pct) s += ' %';
  else if (/₽|"р\.?"|"руб/i.test(cur)) s += ' ₽';
  else if (/₸/.test(cur)) s += ' ₸';
  else if (/\[\$\$|"\$"|^\$/.test(cur)) s += ' $';
  else if (/€/.test(cur)) s += ' €';
  return s;
}

export function cellText(c: PCell): string {
  if (c.v === null || c.v === undefined) return '';
  if (c.t === 'n' && typeof c.v === 'number') return numText(c.v, c.f);
  if (c.t === 'd' && typeof c.v === 'string') {
    const d = new Date(c.v);
    const p = (n: number) => String(n).padStart(2, '0');
    const date = `${p(d.getUTCDate())}.${p(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
    return d.getUTCHours() || d.getUTCMinutes() ? `${date} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}` : date;
  }
  if (c.t === 'b') return numberIntlLocale() === 'en-GB' ? (c.v ? 'TRUE' : 'FALSE') : c.v ? 'ИСТИНА' : 'ЛОЖЬ';
  return String(c.v);
}
