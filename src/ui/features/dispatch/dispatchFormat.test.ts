import { describe, it, expect } from 'vitest';
import { shortFolio, goodsSummary, mapsUrl, telUrl, shortDate, shortDateTime, whatsappUrl } from './dispatchFormat';

describe('shortFolio', () => {
    it('usa el ultimo segmento tras "-" como cola', () => {
        expect(shortFolio('PED-20261210-0025')).toEqual({ prefix: 'PED-20261210-', tail: '0025' });
        expect(shortFolio('PED-7')).toEqual({ prefix: 'PED-', tail: '7' });
    });

    it('sin guion: ultimos 4 caracteres', () => {
        expect(shortFolio('ABC12345')).toEqual({ prefix: 'ABC1', tail: '2345' });
    });

    it('cortos o vacios no rompen', () => {
        expect(shortFolio('AB')).toEqual({ prefix: '', tail: 'AB' });
        expect(shortFolio('')).toEqual({ prefix: '', tail: '' });
        // termina en guion: segmento vacio -> cae a los ultimos 4
        expect(shortFolio('PED-12345-')).toEqual({ prefix: 'PED-12', tail: '345-' });
    });
});

const item = (id: string, quantity: number, name: string | null, productId = `p-${name}`) => ({
    id, quantity, products: name === null ? null : { id: productId, name },
});

describe('goodsSummary', () => {
    it('un solo producto: suma cantidades (incluso en varias lineas)', () => {
        expect(goodsSummary([item('i1', 3, 'Aguacate Hass'), item('i2', 2, 'Aguacate Hass')]))
            .toEqual({ kind: 'boxes', boxes: 5, name: 'Aguacate Hass' });
    });

    it('varios productos distintos: cuenta y nombres', () => {
        expect(goodsSummary([item('i1', 3, 'Aguacate Hass'), item('i2', 4, 'Limon')]))
            .toEqual({ kind: 'products', count: 2, names: ['Aguacate Hass', 'Limon'] });
    });

    it('sin items -> empty', () => {
        expect(goodsSummary([])).toEqual({ kind: 'empty' });
        expect(goodsSummary(undefined)).toEqual({ kind: 'empty' });
    });

    it('producto sin datos (RLS/borrado) no revienta', () => {
        expect(goodsSummary([item('i1', 2, null)])).toEqual({ kind: 'boxes', boxes: 2, name: '' });
    });
});

describe('mapsUrl', () => {
    it('Google Maps search con direccion, municipio y departamento codificados', () => {
        const url = mapsUrl({ address: 'Col. Escalón, San Salvador', municipality: 'Santa Tecla', department: 'La Libertad' });
        expect(url).toBe(
            'https://www.google.com/maps/search/?api=1&query=' +
            encodeURIComponent('Col. Escalón, San Salvador, Santa Tecla, La Libertad')
        );
    });

    it('solo direccion: usa solo esa', () => {
        expect(mapsUrl({ address: 'Calle 1' })).toBe('https://www.google.com/maps/search/?api=1&query=Calle%201');
    });

    it('sin direccion -> null (aunque haya municipio)', () => {
        expect(mapsUrl({ address: null, municipality: 'X' })).toBeNull();
        expect(mapsUrl({ address: '   ' })).toBeNull();
        expect(mapsUrl(null)).toBeNull();
    });

    it('Order address used: the order address is the whole query (no customer place appended)', () => {
        const url = mapsUrl({ address: 'Calle 1', municipality: 'Santa Tecla' }, 'Col. Escalón, casa 5');
        expect(url).toBe(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('Col. Escalón, casa 5')}`);
    });

    it('Customer address fallback when the order address is blank', () => {
        expect(mapsUrl({ address: 'Calle 1' }, '  ')).toBe('https://www.google.com/maps/search/?api=1&query=Calle%201');
    });

    it('Order address alone works without a customer', () => {
        expect(mapsUrl(null, 'Calle 9')).toBe('https://www.google.com/maps/search/?api=1&query=Calle%209');
    });
});

describe('telUrl', () => {
    it('8 digitos con guion -> tel:+503XXXXXXXX', () => {
        expect(telUrl('7806-5536')).toBe('tel:+50378065536');
    });

    it('formato DB 503XXXXXXXX se conserva', () => {
        expect(telUrl('50378065536')).toBe('tel:+50378065536');
    });

    it('invalido o vacio -> null', () => {
        expect(telUrl('1234')).toBeNull();
        expect(telUrl('')).toBeNull();
        expect(telUrl(null)).toBeNull();
    });
});

describe('shortDate', () => {
    it('dia + mes corto en es-SV', () => {
        expect(shortDate('2026-12-10T18:00:00Z')).toMatch(/^10 dic/);
        expect(shortDate('2026-03-05T18:00:00Z')).toMatch(/^5 mar/);
    });

    it('fecha invalida -> cadena vacia', () => {
        expect(shortDate('no-es-fecha')).toBe('');
    });
});

describe('whatsappUrl', () => {
    it('arma el chat wa.me desde un telefono local o en formato DB', () => {
        expect(whatsappUrl('7806-5536')).toMatch(/50378065536$/);
        expect(whatsappUrl('50378065536')).toMatch(/50378065536$/);
    });

    it('telefono invalido o ausente -> null', () => {
        expect(whatsappUrl('123')).toBeNull();
        expect(whatsappUrl(null)).toBeNull();
    });
});

describe('shortDateTime', () => {
    it('incluye dia, mes corto y hora', () => {
        const out = shortDateTime('2026-12-03T16:07:00.000Z', 'es-SV');
        expect(out).toMatch(/3/);
        expect(out).toMatch(/\d{1,2}:\d{2}/);
    });

    it('fecha invalida -> cadena vacia', () => {
        expect(shortDateTime('nope')).toBe('');
    });
});
