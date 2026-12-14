// Числа в полях ввода: разделители разрядов, десятичная запятая, вид денег. Без зависимостей — проверяется тестами в Node.
// Английский интерфейс (v0.9.0): разряды — запятой, дробная часть — точкой («1,234.5»); русский — как раньше.

let DEC = ',';
let GROUP = '\u00a0';
/** Язык компании задаёт вид чисел в полях; вызывается из i18n при смене языка. */
/** Язык чисел для Intl — без зависимостей от Vue: модуль проверяется в Node. */
export const numberIntlLocale = () => (DEC === '.' ? 'en-GB' : 'ru-RU');
export function setNumberLocale(l: 'ru' | 'en') {
  DEC = l === 'en' ? '.' : ',';
  GROUP = l === 'en' ? ',' : '\u00a0';
}

/**
 * Число в поле ввода — всегда с разделителями разрядов (решение Сергея 07.12.2026): «10 000 000», «1 234,5».
 * Оставляет цифры и одну десятичную запятую (точка тоже считается запятой), группирует целую часть неразрывными пробелами.
 */
export function groupNumberText(raw: string, decimals = 2): string {
  // Английский: запятая — разделитель разрядов, её выбрасываем; русский: точка — тоже десятичная.
  const s = DEC === '.' ? raw.replace(/[^\d.]/g, '') : raw.replace(/[^\d,.]/g, '').replace(/\./g, ',');
  const i = s.indexOf(DEC);
  let int = (i < 0 ? s : s.slice(0, i)).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const frac = i < 0 || decimals === 0 ? null : s.slice(i + 1).replace(/\D/g, '').slice(0, decimals);
  if (int === '' && frac !== null) int = '0';
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return frac === null ? grouped : `${grouped}${DEC}${frac}`;
}
/** Число из текста поля: пробелы любые, запятая — десятичная. Пустое — null. */
export function parseNumberText(text: string): number | null {
  const t = DEC === '.' ? text.replace(/[\s,]/g, '') : text.replace(/\s/g, '').replace(',', '.');
  if (t === '' || t === '.') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
/**
 * Деньги в поле ввода: целое — без копеек («200 000»), дробное — ровно две цифры копеек («200 000,50», не «200 000,5»).
 * Одно правило для ввода, вставки из Excel, загрузки сохранённой версии и «Распределить итог».
 */
export function moneyText(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '';
  const r = Math.round(v * 100) / 100;
  return Number.isInteger(r) ? groupNumberText(String(r), 0) : groupNumberText(r.toFixed(2).replace('.', DEC), 2);
}
/** Текст поля, приведённый к правилу денег; не число — как есть (ошибку покажет проверка). */
export function tidyMoneyText(text: string): string {
  const n = parseNumberText(text.replace(/[₽₸€$]/g, ''));
  return n === null ? text.trim() === '' ? '' : text : moneyText(n);
}
/** Текст поля для числа из данных. */
export const numberToText = (v: number | null | undefined, decimals = 2) =>
  v === null || v === undefined || Number.isNaN(v) ? '' : groupNumberText(String(Number(v.toFixed(decimals))).replace('.', DEC), decimals);
