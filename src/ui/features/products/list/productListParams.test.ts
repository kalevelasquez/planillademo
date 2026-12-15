import { describe, it, expect } from 'vitest';
import {
    DEFAULT_PRODUCT_LIST_PARAMS, PRODUCT_PAGE_SIZE, PRODUCT_CAT_DADOS_DE_BAJA,
    parseProductListParams, serializeProductListParams, toLegacyTab,
} from './productListParams';

const sp = (s: string) => new URLSearchParams(s);

const UUID_A = '123e4567-e89b-12d3-a456-426614174000';

describe('productListParams', () => {
    it('page size is 25', () => {
        expect(PRODUCT_PAGE_SIZE).toBe(25);
    });

    it('empty URL yields defaults (menos-stock, inventario, page 1)', () => {
        expect(parseProductListParams(sp(''))).toEqual({
            tab: 'inventario', cat: '', q: '', orden: 'menos-stock', page: 1,
        });
        expect(DEFAULT_PRODUCT_LIST_PARAMS.orden).toBe('menos-stock');
    });

    it('round-trips a full URL and keeps it identical', () => {
        const original = `cat=${UUID_A}&q=lim&orden=mas-dias&page=2`;
        const parsed = parseProductListParams(sp(original));
        expect(parsed).toEqual({ tab: 'inventario', cat: UUID_A, q: 'lim', orden: 'mas-dias', page: 2 });
        expect(serializeProductListParams(parsed).toString()).toBe(original);
    });

    it('round-trips non-default tab', () => {
        const parsed = parseProductListParams(sp('tab=cuarentena'));
        expect(parsed.tab).toBe('cuarentena');
        expect(serializeProductListParams(parsed).toString()).toBe('tab=cuarentena');
        expect(parseProductListParams(sp('tab=importaciones')).tab).toBe('importaciones');
    });

    it('omits defaults on serialize', () => {
        expect(serializeProductListParams(DEFAULT_PRODUCT_LIST_PARAMS).toString()).toBe('');
        expect(serializeProductListParams({ ...DEFAULT_PRODUCT_LIST_PARAMS, orden: 'menos-stock', page: 1 }).toString()).toBe('');
        expect(serializeProductListParams({ ...DEFAULT_PRODUCT_LIST_PARAMS, orden: 'reciente' }).toString()).toBe('orden=reciente');
    });

    it.each([
        ['orden=foo', 'orden', 'menos-stock'],
        ['tab=zzz', 'tab', 'inventario'],
        ['page=-2', 'page', 1],
        ['page=0', 'page', 1],
        ['page=abc', 'page', 1],
        ['page=2.5', 'page', 1],
        ['page=', 'page', 1],
    ])('invalid %s falls back to the default', (query, key, expected) => {
        expect(parseProductListParams(sp(query))[key as 'orden' | 'tab' | 'page']).toBe(expected);
    });

    it('the three invalid params of the spec fall back together', () => {
        const parsed = parseProductListParams(sp('orden=foo&page=-2&tab=zzz'));
        expect(parsed).toEqual(DEFAULT_PRODUCT_LIST_PARAMS);
    });

    it('accepts large valid pages', () => {
        expect(parseProductListParams(sp('page=120')).page).toBe(120);
    });

    it('supports the "Dados de baja" chip value in cat and round-trips it', () => {
        const parsed = parseProductListParams(sp(`cat=${PRODUCT_CAT_DADOS_DE_BAJA}`));
        expect(parsed.cat).toBe(PRODUCT_CAT_DADOS_DE_BAJA);
        expect(serializeProductListParams(parsed).get('cat')).toBe(PRODUCT_CAT_DADOS_DE_BAJA);
    });

    it.each([['garbage'], ['3'], ['c1'], ["1' or '1'='1"], ['123e4567-e89b-12d3-a456-42661417400']])(
        'cat=%s (not a uuid and not the baja sentinel) falls back to Todos',
        raw => {
            expect(parseProductListParams(sp(`cat=${encodeURIComponent(raw)}`)).cat).toBe('');
        },
    );

    it('keeps a uuid-shaped cat (any case) and the baja sentinel', () => {
        expect(parseProductListParams(sp(`cat=${UUID_A}`)).cat).toBe(UUID_A);
        expect(parseProductListParams(sp(`cat=${UUID_A.toUpperCase()}`)).cat).toBe(UUID_A.toUpperCase());
        expect(parseProductListParams(sp('cat=baja')).cat).toBe('baja');
    });

    it('serialize does not mutate/ignore unrelated state and encodes q', () => {
        const out = serializeProductListParams({ ...DEFAULT_PRODUCT_LIST_PARAMS, q: 'L 2041&x' });
        expect(out.get('q')).toBe('L 2041&x');
    });
});

describe('toLegacyTab', () => {
    it('maps URL tabs to the useQuarantine tab names', () => {
        expect(toLegacyTab('inventario')).toBe('active');
        expect(toLegacyTab('cuarentena')).toBe('quarantine');
        expect(toLegacyTab('importaciones')).toBe('history');
    });
});
