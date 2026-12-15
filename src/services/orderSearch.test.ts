import { describe, it, expect } from 'vitest';
import {
    sanitizeSearchTerm,
    toPhoneDigits,
    buildCustomerSearchFilter,
    buildOrderSearchFilter,
    applyOrderFilters,
} from './orderSearch';

/** Query falso que registra las llamadas de filtro (cada metodo devuelve el mismo objeto). */
const recorder = () => {
    const calls: Array<[string, ...unknown[]]> = [];
    const q = {
        eq: (...a: unknown[]) => { calls.push(['eq', ...a]); return q; },
        is: (...a: unknown[]) => { calls.push(['is', ...a]); return q; },
        gte: (...a: unknown[]) => { calls.push(['gte', ...a]); return q; },
        lte: (...a: unknown[]) => { calls.push(['lte', ...a]); return q; },
    };
    return { q, calls };
};

describe('applyOrderFilters - handledBy (R3a)', () => {
    it("'none' -> is(handled_by, null)", () => {
        const { q, calls } = recorder();
        applyOrderFilters(q, { handledBy: 'none' });
        expect(calls).toEqual([['is', 'handled_by', null]]);
    });

    it('id -> eq(handled_by, id)', () => {
        const { q, calls } = recorder();
        applyOrderFilters(q, { handledBy: 'u7' });
        expect(calls).toEqual([['eq', 'handled_by', 'u7']]);
    });

    it('sin handledBy no agrega filtro de despachador', () => {
        const { q, calls } = recorder();
        applyOrderFilters(q, { status: 'Approved' });
        expect(calls).toEqual([['eq', 'status', 'Approved']]);
    });

    it('convive con vendedor (seller_id) sin pisarlo', () => {
        const { q, calls } = recorder();
        applyOrderFilters(q, { sellerId: 's1', handledBy: 'none' });
        expect(calls).toEqual([['eq', 'seller_id', 's1'], ['is', 'handled_by', null]]);
    });
});

describe('sanitizeSearchTerm', () => {
    it('quita caracteres especiales de PostgREST: , ( ) * % \\ : y comillas', () => {
        expect(sanitizeSearchTerm('a,b)(')).toBe('ab');
        expect(sanitizeSearchTerm('x*y%z')).toBe('xyz');
        expect(sanitizeSearchTerm('a\\b:c')).toBe('abc');
        expect(sanitizeSearchTerm(`"hola" 'mundo'`)).toBe('hola mundo');
    });

    it('recorta espacios y conserva texto normal / acentos', () => {
        expect(sanitizeSearchTerm('  Camaronera Peña  ')).toBe('Camaronera Peña');
    });

    it('colapsa a vacio si solo hay caracteres especiales', () => {
        expect(sanitizeSearchTerm(',()*%')).toBe('');
        expect(sanitizeSearchTerm('   ')).toBe('');
    });
});

describe('toPhoneDigits', () => {
    it('deja solo digitos', () => {
        expect(toPhoneDigits('7777-1234')).toBe('77771234');
        expect(toPhoneDigits('+503 7777 1234')).toBe('50377771234');
        expect(toPhoneDigits('abc')).toBe('');
    });
});

describe('buildCustomerSearchFilter', () => {
    it('nombre: business_name y contact_name con ilike, sin telefono (<3 digitos)', () => {
        expect(buildCustomerSearchFilter('Juan')).toBe(
            'business_name.ilike.%Juan%,contact_name.ilike.%Juan%'
        );
        expect(buildCustomerSearchFilter('a1')).toBe('business_name.ilike.%a1%,contact_name.ilike.%a1%');
    });

    it('con >=3 digitos agrega phone con los digitos normalizados', () => {
        expect(buildCustomerSearchFilter('7777-1234')).toBe(
            'business_name.ilike.%7777-1234%,contact_name.ilike.%7777-1234%,phone.ilike.%77771234%'
        );
    });

    it('termino sanitizado: "a,b)(" no inyecta separadores', () => {
        const f = buildCustomerSearchFilter('a,b)(');
        expect(f).toBe('business_name.ilike.%ab%,contact_name.ilike.%ab%');
        expect(f!.split(',')).toHaveLength(2);
    });

    it('vacio tras sanitizar -> null (sin filtro)', () => {
        expect(buildCustomerSearchFilter(',()')).toBeNull();
        expect(buildCustomerSearchFilter('')).toBeNull();
    });
});

describe('buildOrderSearchFilter', () => {
    it('sin clientes: solo order_number', () => {
        expect(buildOrderSearchFilter('PED-1', [])).toBe('order_number.ilike.%PED-1%');
    });

    it('con clientes: order_number OR customer_id.in', () => {
        expect(buildOrderSearchFilter('Juan', ['c1', 'c2'])).toBe(
            'order_number.ilike.%Juan%,customer_id.in.(c1,c2)'
        );
    });

    it('vacio tras sanitizar -> null', () => {
        expect(buildOrderSearchFilter('(),', ['c1'])).toBeNull();
    });

    it('aplica la sanitizacion al folio', () => {
        expect(buildOrderSearchFilter('a,b)(', [])).toBe('order_number.ilike.%ab%');
    });
});
