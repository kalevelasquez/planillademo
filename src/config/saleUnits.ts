import type { ParseKeys } from 'i18next';

/**
 * Unidades de venta (whatsapp-bot-2b). Lista cerrada: mismo orden que el CHECK de SQL
 * (`products.sale_unit` / `tenants.default_sale_unit`) y que `supabase/functions/_shared/whatsappUnits.ts`.
 */
export const SALE_UNITS = ['caja', 'bolsa', 'unidad', 'libra', 'saco', 'docena'] as const;

export type SaleUnit = (typeof SALE_UNITS)[number];

/** Unidad de respaldo cuando el tenant no tiene configurada otra (DEFAULT de la columna). */
export const DEFAULT_SALE_UNIT: SaleUnit = 'unidad';

export const isSaleUnit = (value: unknown): value is SaleUnit =>
    typeof value === 'string' && (SALE_UNITS as readonly string[]).includes(value);

/** Key i18n (`saleUnits.<codigo>`) del nombre de la unidad. */
export const saleUnitLabelKey = (unit: SaleUnit): ParseKeys => `saleUnits.${unit}` as ParseKeys;
