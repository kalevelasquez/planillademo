import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('./authService', () => ({ supabase: { rpc: mocks.rpc } }));

import { getStoreWhatsapp, setStoreWhatsapp, StoreConfigError } from './storeConfigService';

beforeEach(() => vi.clearAllMocks());

describe('getStoreWhatsapp (RPC get_store_whatsapp)', () => {
    it('devuelve el numero guardado', async () => {
        mocks.rpc.mockResolvedValue({ data: '50377772397', error: null });
        await expect(getStoreWhatsapp()).resolves.toBe('50377772397');
        expect(mocks.rpc).toHaveBeenCalledWith('get_store_whatsapp');
    });

    it('sin numero (NULL o vacio) => null', async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: null });
        await expect(getStoreWhatsapp()).resolves.toBeNull();
        mocks.rpc.mockResolvedValue({ data: '  ', error: null });
        await expect(getStoreWhatsapp()).resolves.toBeNull();
    });

    it('42501 => StoreConfigError adminOnly', async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'forbidden' } });
        await expect(getStoreWhatsapp()).rejects.toMatchObject({ i18nKey: 'settings.storeWhatsapp.adminOnly' });
    });

    it('otro error => StoreConfigError generico sin filtrar el mensaje de la BD', async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'detalle interno' } });
        const err = await getStoreWhatsapp().catch((e) => e);
        expect(err).toBeInstanceOf(StoreConfigError);
        expect(err.i18nKey).toBe('settings.storeWhatsapp.error');
        expect(err.message).not.toContain('detalle interno');
    });
});

describe('setStoreWhatsapp (RPC set_store_whatsapp)', () => {
    it('envia p_number tal cual (el servidor normaliza) y devuelve el normalizado', async () => {
        mocks.rpc.mockResolvedValue({ data: '50377772397', error: null });
        await expect(setStoreWhatsapp('7777-2397')).resolves.toBe('50377772397');
        expect(mocks.rpc).toHaveBeenCalledWith('set_store_whatsapp', { p_number: '7777-2397' });
    });

    it('null o vacio => envia cadena vacia (NULL en BD) y devuelve null', async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: null });
        await expect(setStoreWhatsapp(null)).resolves.toBeNull();
        expect(mocks.rpc).toHaveBeenLastCalledWith('set_store_whatsapp', { p_number: '' });
        await expect(setStoreWhatsapp('   ')).resolves.toBeNull();
        expect(mocks.rpc).toHaveBeenLastCalledWith('set_store_whatsapp', { p_number: '' });
    });

    it('SC001 => invalid', async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: { code: 'SC001', message: 'invalid_whatsapp' } });
        await expect(setStoreWhatsapp('123')).rejects.toMatchObject({ i18nKey: 'settings.storeWhatsapp.invalid' });
    });

    it('42501 => adminOnly; otro => error generico', async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'forbidden' } });
        await expect(setStoreWhatsapp('7777-2397')).rejects.toMatchObject({ i18nKey: 'settings.storeWhatsapp.adminOnly' });
        mocks.rpc.mockResolvedValue({ data: null, error: { code: '08006', message: 'x' } });
        await expect(setStoreWhatsapp('7777-2397')).rejects.toMatchObject({ i18nKey: 'settings.storeWhatsapp.error' });
    });

    it('excepcion de red => error generico (no lanza otra cosa)', async () => {
        mocks.rpc.mockRejectedValue(new TypeError('Failed to fetch'));
        await expect(setStoreWhatsapp('7777-2397')).rejects.toBeInstanceOf(StoreConfigError);
    });
});
