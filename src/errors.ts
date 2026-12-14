import { tt } from './i18n.js';
/** Ошибка API: код, сообщение для пользователя, поле формы и подробности. Формат как в MDM. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details: Record<string, unknown> = {},
    public readonly field: string | null = null,
  ) {
    super(message);
  }
}

export const notFound = () => new ApiError(404, 'NOT_FOUND', tt('Не найдено: запись удалена или у вас нет к ней доступа. Обновите страницу.'));
export const forbidden = (message = tt('В вашей роли это действие недоступно.')) => new ApiError(403, 'FORBIDDEN', message);
export const required = (field: string, message = tt('Заполните обязательные поля.')) =>
  new ApiError(422, 'FIELD_REQUIRED', message, {}, field);
export const invalid = (field: string, message: string, code = 'INVALID_FIELD') => new ApiError(422, code, message, {}, field);
/** Сообщение показывается плашкой в окне, а не под полем, поэтому называет поле: «Заполните поле «Название».» */
export const requiredLabel = (field: string, label: string) => required(field, tt('Заполните поле «{label}».', { label: label }));
export const tooLong = (field: string, label: string, max: number) => invalid(field, tt('«{label}» — не длиннее {max} символов.', { label: label, max: max }));
/** Запрос не того вида: в интерфейсе так не бывает, поэтому пользователю — что сделать, а не что сломалось. */
export const malformed = (field: string) => invalid(field, tt('Не удалось сохранить: данные устарели. Обновите страницу и повторите.'), 'MALFORMED');

/** Ошибки ограничений PostgreSQL, которые означают нарушение правил данных, а не сбой. */
export function fromPg(e: unknown): ApiError | null {
  const err = e as { code?: string; constraint?: string; table?: string };
  if (err?.code === '23P01') {
    if (err.table === 'user_manager') return new ApiError(422, 'PERIOD_OVERLAP', tt('У сотрудника уже есть руководитель на эти даты.'));
    if (err.table === 'kam_assignment') return new ApiError(422, 'PERIOD_OVERLAP', tt('У сети уже есть закрепление на эти даты. Обновите список сотрудников.'), {}, 'network_id');
    return new ApiError(422, 'PERIOD_OVERLAP', tt('Даты пересекаются с уже действующим периодом. Выберите другие даты.'), { table: err.table });
  }
  if (err?.code === '23505') {
    const c = err.constraint ?? '';
    if (c.includes('inn')) return new ApiError(422, 'DUPLICATE', tt('Юрлицо с таким ИНН или БИН уже есть.'), {}, 'inn');
    if (c.includes('name')) return new ApiError(422, 'DUPLICATE', tt('Запись с таким названием уже есть.'), {}, 'name');
    return new ApiError(422, 'DUPLICATE', tt('Такая запись уже есть.'), { constraint: c });
  }
  if (err?.code === '23503') return new ApiError(422, 'INVALID_REFERENCE', tt('Связанная запись удалена. Обновите страницу и повторите.'), { constraint: err.constraint });
  if (err?.code === '23514') return new ApiError(422, 'INVALID_FIELD', tt('Проверьте введённые значения.'), { constraint: err.constraint });
  if (err?.code === '22007' || err?.code === '22008') return new ApiError(422, 'INVALID_FIELD', tt('Дата указана неверно. Введите её в формате ДД.ММ.ГГГГ.'));
  return null;
}
