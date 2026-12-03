import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const state = vi.hoisted(() => ({ placeholder: true, whatsapp: null as string | null }));

vi.mock('./useStoreWhatsapp', () => ({ useStoreWhatsapp: () => state.whatsapp }));
vi.mock('../../../../config/brand', async (importOriginal) => {
    const mod = await importOriginal<typeof import('../../../../config/brand')>();
    return {
        ...mod,
        get CONTACT() {
            return { ...mod.CONTACT, IS_PLACEHOLDER: state.placeholder };
        },
    };
});

import { useStoreContact } from './useStoreContact';

beforeEach(() => {
    state.placeholder = true;
    state.whatsapp = null;
});

describe('useStoreContact', () => {
    it('placeholder y sin numero (o cargando): nada que mostrar', () => {
        const { result } = renderHook(() => useStoreContact());
        expect(result.current).toEqual({ whatsappNumber: null, whatsappUrl: null, showCommercial: false, hasContact: false });
    });

    it('placeholder con numero: solo WhatsApp, con su wa.me', () => {
        state.whatsapp = '50377777777';
        const { result } = renderHook(() => useStoreContact());
        expect(result.current).toEqual({
            whatsappNumber: '50377777777',
            whatsappUrl: 'https://wa.me/50377777777',
            showCommercial: false,
            hasContact: true,
        });
    });

    it('IS_PLACEHOLDER false: los datos comerciales cuentan como contacto aunque no haya numero', () => {
        state.placeholder = false;
        const { result } = renderHook(() => useStoreContact());
        expect(result.current.showCommercial).toBe(true);
        expect(result.current.hasContact).toBe(true);
        expect(result.current.whatsappUrl).toBeNull();
    });
});
