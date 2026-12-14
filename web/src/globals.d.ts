// tt() в шаблонах (main.ts → globalProperties).
export {};
declare module 'vue' {
  interface ComponentCustomProperties {
    /** Перевод строки интерфейса (i18n.ts). */
    tt: (ru: string, vars?: Record<string, unknown>) => string;
  }
}
