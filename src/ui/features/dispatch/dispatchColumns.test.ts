import { describe, it, expect } from 'vitest';
import { buildColumnQueries, DISPATCH_PAGE_SIZE, DEFAULT_DISPATCH_LIMITS } from './dispatchColumns';
import { DEFAULT_DISPATCH_PARAMS } from './dispatchParams';

const NOW = new Date('2026-12-15T12:00:00.000Z');
const LIMITS = { 'por-preparar': 10, 'en-preparacion': 20, entregados: 30 };

const byColumn = (queries: ReturnType<typeof buildColumnQueries>) =>
    Object.fromEntries(queries.map(q => [q.column, q]));

describe('buildColumnQueries', () => {
    it('devuelve 3 consultas, una por columna, con estado y limite propios', () => {
        const q = byColumn(buildColumnQueries(DEFAULT_DISPATCH_PARAMS, LIMITS, NOW));
        expect(Object.keys(q)).toEqual(['por-preparar', 'en-preparacion', 'entregados']);
        expect(q['por-preparar']).toMatchObject({ status: 'Approved', limit: 10 });
        expect(q['en-preparacion']).toMatchObject({ status: 'In Preparation', limit: 20 });
        expect(q.entregados).toMatchObject({ status: 'Delivered', limit: 30 });
    });

    it('limites por defecto: 10 por columna', () => {
        expect(DISPATCH_PAGE_SIZE).toBe(10);
        expect(DEFAULT_DISPATCH_LIMITS).toEqual({ 'por-preparar': 10, 'en-preparacion': 10, entregados: 10 });
    });

    it('orden antiguos: Por preparar / En preparacion created_at ASC; Entregados delivered_at DESC fijo', () => {
        const q = byColumn(buildColumnQueries({ ...DEFAULT_DISPATCH_PARAMS, orden: 'antiguos' }, LIMITS, NOW));
        expect(q['por-preparar']).toMatchObject({ orderBy: 'created_at', ascending: true });
        expect(q['en-preparacion']).toMatchObject({ orderBy: 'created_at', ascending: true });
        expect(q.entregados).toMatchObject({ orderBy: 'delivered_at', ascending: false });
    });

    it('orden recientes: voltea Por preparar / En preparacion (DESC) y Entregados no cambia', () => {
        const q = byColumn(buildColumnQueries({ ...DEFAULT_DISPATCH_PARAMS, orden: 'recientes' }, LIMITS, NOW));
        expect(q['por-preparar']).toMatchObject({ orderBy: 'created_at', ascending: false });
        expect(q['en-preparacion']).toMatchObject({ orderBy: 'created_at', ascending: false });
        expect(q.entregados).toMatchObject({ orderBy: 'delivered_at', ascending: false });
    });

    it('sin rango de fechas: Entregados lleva ventana de 7 dias (now - 7d); las otras no', () => {
        const q = byColumn(buildColumnQueries(DEFAULT_DISPATCH_PARAMS, LIMITS, NOW));
        expect(q.entregados.deliveredSince).toBe('2026-12-08T12:00:00.000Z');
        expect(q['por-preparar'].deliveredSince).toBeUndefined();
        expect(q['en-preparacion'].deliveredSince).toBeUndefined();
    });

    it('con desde O hasta, el rango REEMPLAZA la ventana (no hay deliveredSince)', () => {
        const onlyFrom = byColumn(buildColumnQueries({ ...DEFAULT_DISPATCH_PARAMS, desde: '2026-12-01' }, LIMITS, NOW));
        const onlyTo = byColumn(buildColumnQueries({ ...DEFAULT_DISPATCH_PARAMS, hasta: '2026-12-10' }, LIMITS, NOW));
        expect(onlyFrom.entregados.deliveredSince).toBeUndefined();
        expect(onlyTo.entregados.deliveredSince).toBeUndefined();
    });

    it('desde/hasta y despachador se pasan a TODAS las columnas como filtros', () => {
        const params = { ...DEFAULT_DISPATCH_PARAMS, desde: '2026-12-01', hasta: '2026-12-10', despachador: 'none' };
        for (const query of buildColumnQueries(params, LIMITS, NOW)) {
            expect(query.filters).toMatchObject({
                status: query.status, dateFrom: '2026-12-01', dateTo: '2026-12-10', handledBy: 'none',
            });
        }
    });

    it('sin filtros opcionales: undefined (no strings vacios)', () => {
        const [first] = buildColumnQueries(DEFAULT_DISPATCH_PARAMS, LIMITS, NOW);
        expect(first.filters.dateFrom).toBeUndefined();
        expect(first.filters.dateTo).toBeUndefined();
        expect(first.filters.handledBy).toBeUndefined();
    });
});
