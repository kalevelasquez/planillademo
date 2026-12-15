/**
 * Busqueda de pedidos (R2a). Todo texto del usuario se sanitiza ANTES de interpolarlo en
 * `.or()` de PostgREST: `, ( ) * % \ :` y comillas rompen o inyectan filtros.
 */

import type { OrderFilters } from './orderService';

const UNSAFE_POSTGREST_CHARS = /[,()*%\\:"'`]/g;
const MIN_PHONE_DIGITS = 3;

export const sanitizeSearchTerm = (raw: string): string =>
    (raw ?? '').replace(UNSAFE_POSTGREST_CHARS, '').trim();

export const toPhoneDigits = (raw: string): string => (raw ?? '').replace(/\D/g, '');

/** Subconjunto estructural del query builder de Supabase usado por `applyOrderFilters`. */
interface FilterableQuery {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    eq(column: string, value: any): any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    is(column: string, value: any): any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    gte(column: string, value: any): any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    lte(column: string, value: any): any;
}

/** Filtros compartidos por `getOrders` y `getAllOrders` (la lista y la exportacion no pueden divergir). */
export const applyOrderFilters = <Q extends FilterableQuery>(query: Q, filters?: OrderFilters): Q => {
    let q: FilterableQuery = query;
    if (!filters) return query;
    if (filters.status) q = q.eq('status', filters.status);
    if (filters.dateFrom) q = q.gte('created_at', `${filters.dateFrom}T00:00:00`);
    // Sufijo Z = UTC explicito, evita ambiguedad con timestamps UTC de Supabase
    if (filters.dateTo) q = q.lte('created_at', `${filters.dateTo}T23:59:59Z`);
    if (filters.customerId) q = q.eq('customer_id', filters.customerId);
    if (filters.channel === 'web') q = q.eq('origin', 'web').eq('channel', 'tienda');
    if (filters.channel === 'whatsapp') q = q.eq('channel', 'whatsapp');
    if (filters.sellerId === 'none') q = q.is('seller_id', null);
    else if (filters.sellerId) q = q.eq('seller_id', filters.sellerId);
    if (filters.handledBy === 'none') q = q.is('handled_by', null);
    else if (filters.handledBy) q = q.eq('handled_by', filters.handledBy);
    return q as Q;
};

/** Filtro `.or()` para la pre-consulta de clientes; `null` = sin filtro (termino vacio). */
export const buildCustomerSearchFilter = (raw: string): string | null => {
    const term = sanitizeSearchTerm(raw);
    if (!term) return null;
    const parts = [`business_name.ilike.%${term}%`, `contact_name.ilike.%${term}%`];
    const digits = toPhoneDigits(term);
    if (digits.length >= MIN_PHONE_DIGITS) parts.push(`phone.ilike.%${digits}%`);
    return parts.join(',');
};

/** Filtro `.or()` sobre orders: folio OR cliente coincidente. `null` = sin filtro. */
export const buildOrderSearchFilter = (raw: string, customerIds: string[]): string | null => {
    const term = sanitizeSearchTerm(raw);
    if (!term) return null;
    const parts = [`order_number.ilike.%${term}%`];
    if (customerIds.length > 0) parts.push(`customer_id.in.(${customerIds.join(',')})`);
    return parts.join(',');
};
