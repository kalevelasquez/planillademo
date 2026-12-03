import { describe, it, expect } from 'vitest';
import { classifyLoggedInOrderError } from './whatsappOrderFlow';
import { StoreError } from '../../../services/storeService';

describe('classifyLoggedInOrderError (RPC store_create_order)', () => {
    it('StoreError de negocio (SW00x / 42501 ya mapeados) => business con su clave', () => {
        expect(classifyLoggedInOrderError(new StoreError('store.errors.too_many_pending'))).toEqual({
            kind: 'business',
            i18nKey: 'store.errors.too_many_pending',
        });
        expect(classifyLoggedInOrderError(new StoreError('store.errors.auth_required')).kind).toBe('business');
        expect(classifyLoggedInOrderError(new StoreError('store.errors.invalid_channel')).kind).toBe('business');
    });

    it('stock insuficiente conserva el producto', () => {
        expect(classifyLoggedInOrderError(new StoreError('store.errors.insufficient_availability', 'Pera'))).toEqual({
            kind: 'business',
            i18nKey: 'store.errors.insufficient_availability',
            product: 'Pera',
        });
    });

    it('generic (red/fetch fallido/PostgREST inesperado) => degraded', () => {
        expect(classifyLoggedInOrderError(new StoreError('store.errors.generic'))).toEqual({ kind: 'degraded' });
    });

    it('un error que no es StoreError => degraded', () => {
        expect(classifyLoggedInOrderError(new TypeError('Failed to fetch'))).toEqual({ kind: 'degraded' });
        expect(classifyLoggedInOrderError(undefined)).toEqual({ kind: 'degraded' });
    });
});
