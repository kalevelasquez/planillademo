import { describe, it, expect } from 'vitest';
import {
    DEFAULT_DISPATCH_PARAMS,
    parseDispatchParams,
    serializeDispatchParams,
    type DispatchParams,
} from './dispatchParams';

const parse = (qs: string) => parseDispatchParams(new URLSearchParams(qs));

describe('parseDispatchParams', () => {
    it('URL vacia -> defaults (mas antiguos primero, tab por-preparar)', () => {
        expect(parse('')).toEqual(DEFAULT_DISPATCH_PARAMS);
        expect(DEFAULT_DISPATCH_PARAMS).toEqual({
            q: '', despachador: '', desde: '', hasta: '', orden: 'antiguos', pedido: '', tab: 'por-preparar',
        });
    });

    it('restaura filtros: ?q=Maria&orden=recientes', () => {
        expect(parse('q=Maria&orden=recientes')).toMatchObject({ q: 'Maria', orden: 'recientes' });
    });

    it('orden invalido cae al default', () => {
        expect(parse('orden=zzz').orden).toBe('antiguos');
        // valores del spec original (asc|desc) NO son el enum interno: design.md gana
        expect(parse('orden=desc').orden).toBe('antiguos');
    });

    it('tab invalido cae a por-preparar; validos se aceptan', () => {
        expect(parse('tab=nope').tab).toBe('por-preparar');
        expect(parse('tab=entregados').tab).toBe('entregados');
        expect(parse('tab=en-preparacion').tab).toBe('en-preparacion');
    });

    it('fechas: ISO valida se conserva, invalida se descarta', () => {
        expect(parse('desde=2026-12-01&hasta=2026-12-15')).toMatchObject({ desde: '2026-12-01', hasta: '2026-12-15' });
        expect(parse('desde=2026-13-01&hasta=ayer')).toMatchObject({ desde: '', hasta: '' });
    });

    it('rango invertido (desde > hasta): se intercambian (S4, design gana sobre spec)', () => {
        expect(parse('desde=2026-12-15&hasta=2026-12-01')).toMatchObject({ desde: '2026-12-01', hasta: '2026-12-15' });
    });

    it('rango valido, iguales o con un solo extremo: sin cambios', () => {
        expect(parse('desde=2026-12-01&hasta=2026-12-15')).toMatchObject({ desde: '2026-12-01', hasta: '2026-12-15' });
        expect(parse('desde=2026-12-05&hasta=2026-12-05')).toMatchObject({ desde: '2026-12-05', hasta: '2026-12-05' });
        expect(parse('desde=2026-12-15')).toMatchObject({ desde: '2026-12-15', hasta: '' });
        expect(parse('hasta=2026-12-01')).toMatchObject({ desde: '', hasta: '2026-12-01' });
    });

    it('despachador acepta none o un id; pedido es el id abierto', () => {
        expect(parse('despachador=none').despachador).toBe('none');
        expect(parse('despachador=u-7&pedido=o-9')).toMatchObject({ despachador: 'u-7', pedido: 'o-9' });
    });
});

describe('serializeDispatchParams', () => {
    it('omite todos los valores por defecto (URL limpia)', () => {
        expect(serializeDispatchParams(DEFAULT_DISPATCH_PARAMS).toString()).toBe('');
    });

    it('serializa solo lo no-default', () => {
        const p: DispatchParams = {
            ...DEFAULT_DISPATCH_PARAMS, q: 'Maria', orden: 'recientes', despachador: 'none', pedido: 'o1', tab: 'entregados',
            desde: '2026-12-01', hasta: '2026-12-15',
        };
        const sp = serializeDispatchParams(p);
        expect(sp.get('q')).toBe('Maria');
        expect(sp.get('orden')).toBe('recientes');
        expect(sp.get('despachador')).toBe('none');
        expect(sp.get('pedido')).toBe('o1');
        expect(sp.get('tab')).toBe('entregados');
        expect(sp.get('desde')).toBe('2026-12-01');
        expect(sp.get('hasta')).toBe('2026-12-15');
    });

    it('orden por defecto y tab por defecto no aparecen', () => {
        const sp = serializeDispatchParams({ ...DEFAULT_DISPATCH_PARAMS, q: 'x' });
        expect(sp.toString()).toBe('q=x');
    });

    it('round-trip: parse(serialize(p)) === p', () => {
        const p: DispatchParams = {
            q: 'a b', despachador: 'u1', desde: '2026-01-02', hasta: '2026-02-03', orden: 'recientes', pedido: 'o5', tab: 'en-preparacion',
        };
        expect(parseDispatchParams(serializeDispatchParams(p))).toEqual(p);
    });
});
