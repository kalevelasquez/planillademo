/** Formato numerico compartido (Inventario R4a, Inicio R6a, Perfil de cliente R5a). `lang` = idioma activo de i18n. */
const safe = (n: number): number => (Number.isFinite(n) ? n : 0);

export const formatInt = (n: number, lang: string): string =>
    new Intl.NumberFormat(lang, { maximumFractionDigits: 0 }).format(safe(n));

export const formatMoney = (n: number, lang: string): string =>
    `$${new Intl.NumberFormat(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(safe(n))}`;
