import { describe, it, expect } from 'vitest';
import {
    tabToQuery,
    parseOrderListParams,
    serializeOrderListParams,
    formatRange,
    ORDER_PAGE_SIZE,
    DEFAULT_ORDER_LIST_PARAMS,
} from './orderListParams';

describe('tabToQuery', () => {
    it('por-aprobar -> Pending, ascendente (mas antiguo primero), con items', () => {
        expect(tabToQuery('por-aprobar')).toEqual({ status: 'Pending', ascending: true, withItems: true });
    });

    it('todos -> sin status, descendente, sin items', () => {
        expect(tabToQuery('todos')).toEqual({ status: undefined, ascending: false, withItems: false });
    });

    it.each([
        ['borrador', 'Draft'],
        ['aprobado', 'Approved'],
        ['en-preparacion', 'In Preparation'],
        ['entregado', 'Delivered'],
        ['cancelado', 'Cancelled'],
    ] as const)('%s -> %s descendente', (tab, status) => {
        expect(tabToQuery(tab)).toEqual({ status, ascending: false, withItems: false });
    });
});

describe('parseOrderListParams', () => {
    it('sin params devuelve defaults', () => {
        const p = parseOrderListParams(new URLSearchParams(''));
        expect(p).toEqual(DEFAULT_ORDER_LIST_PARAMS);
        expect(p.tab).toBeUndefined();
        expect(p.page).toBe(1);
        expect(p.canal).toBe('todos');
    });

    it('parsea todos los campos validos', () => {
        const p = parseOrderListParams(
            new URLSearchParams('tab=aprobado&q=juan&canal=web&desde=2026-01-01&hasta=2026-01-31&vendedor=u1&page=3&customer_id=c9')
        );
        expect(p).toEqual({
            tab: 'aprobado', q: 'juan', canal: 'web', desde: '2026-01-01', hasta: '2026-01-31',
            vendedor: 'u1', page: 3, customerId: 'c9',
        });
    });

    it('vendedor=none se conserva', () => {
        expect(parseOrderListParams(new URLSearchParams('vendedor=none')).vendedor).toBe('none');
    });

    it('tab invalido cae a undefined (el contenedor resuelve el default)', () => {
        expect(parseOrderListParams(new URLSearchParams('tab=xx')).tab).toBeUndefined();
    });

    it('canal invalido cae a todos', () => {
        expect(parseOrderListParams(new URLSearchParams('canal=fax')).canal).toBe('todos');
        expect(parseOrderListParams(new URLSearchParams('canal=whatsapp')).canal).toBe('whatsapp');
    });

    it.each(['0', '-2', 'abc', '1.5', ''])('page "%s" invalida -> 1', (v) => {
        expect(parseOrderListParams(new URLSearchParams(`page=${v}`)).page).toBe(1);
    });

    it('page valida >= 1', () => {
        expect(parseOrderListParams(new URLSearchParams('page=1')).page).toBe(1);
        expect(parseOrderListParams(new URLSearchParams('page=12')).page).toBe(12);
    });

    it('fechas con formato invalido se ignoran', () => {
        const p = parseOrderListParams(new URLSearchParams('desde=ayer&hasta=2026-13-99x'));
        expect(p.desde).toBe('');
        expect(p.hasta).toBe('');
    });
});

describe('serializeOrderListParams', () => {
    it('omite defaults (url limpia)', () => {
        expect(serializeOrderListParams(DEFAULT_ORDER_LIST_PARAMS).toString()).toBe('');
    });

    it('round-trip de un estado completo', () => {
        const state = {
            tab: 'en-preparacion' as const, q: 'a b', canal: 'whatsapp' as const, desde: '2026-02-01',
            hasta: '2026-02-28', vendedor: 'none', page: 2, customerId: 'c1',
        };
        expect(parseOrderListParams(serializeOrderListParams(state))).toEqual(state);
    });

    it('serializa solo lo que difiere del default', () => {
        const s = serializeOrderListParams({ ...DEFAULT_ORDER_LIST_PARAMS, tab: 'por-aprobar', page: 2 });
        expect(s.get('tab')).toBe('por-aprobar');
        expect(s.get('page')).toBe('2');
        expect(s.has('q')).toBe(false);
        expect(s.has('canal')).toBe(false);
    });
});

describe('formatRange', () => {
    it('pagina 2 de 60 con size 25 -> 26-50 de 60', () => {
        expect(formatRange(2, 25, 60)).toEqual({ from: 26, to: 50, total: 60 });
    });

    it('ultima pagina parcial', () => {
        expect(formatRange(3, 25, 60)).toEqual({ from: 51, to: 60, total: 60 });
    });

    it('total 0 -> 0-0 de 0', () => {
        expect(formatRange(1, 25, 0)).toEqual({ from: 0, to: 0, total: 0 });
    });

    it('pagina unica con pocos', () => {
        expect(formatRange(1, 25, 7)).toEqual({ from: 1, to: 7, total: 7 });
    });
});

describe('ORDER_PAGE_SIZE', () => {
    it('es 25', () => {
        expect(ORDER_PAGE_SIZE).toBe(25);
    });
});
