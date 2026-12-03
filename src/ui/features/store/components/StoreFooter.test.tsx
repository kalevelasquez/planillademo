import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const state = vi.hoisted(() => ({ placeholder: true, whatsapp: null as string | null }));

vi.mock('../hooks/useStoreWhatsapp', () => ({ useStoreWhatsapp: () => state.whatsapp }));
vi.mock('../../../../config/brand', async (importOriginal) => {
    const mod = await importOriginal<typeof import('../../../../config/brand')>();
    return {
        ...mod,
        get CONTACT() {
            return { ...mod.CONTACT, IS_PLACEHOLDER: state.placeholder };
        },
    };
});

import { StoreFooter } from './StoreFooter';
import { BRAND } from '../../../../config/brand';

const renderFooter = () =>
    render(
        <MemoryRouter>
            <StoreFooter />
        </MemoryRouter>,
    );

beforeEach(() => {
    state.placeholder = true;
    state.whatsapp = null;
});

describe('StoreFooter', () => {
    it('incluye el acceso de empleados a /login, el catalogo y la marca', () => {
        renderFooter();
        expect(screen.getByRole('contentinfo')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Acceso empleados' })).toHaveAttribute('href', '/login');
        expect(screen.getByRole('link', { name: 'Catálogo' })).toHaveAttribute('href', '/tienda');
        expect(screen.getByText(BRAND.TAGLINE)).toBeInTheDocument();
        expect(screen.getByText(new RegExp(`${new Date().getFullYear()} ${BRAND.NAME}`, 'i'))).toBeInTheDocument();
    });

    it('el enlace de contacto apunta a la seccion de contacto de la landing cuando esta existe', () => {
        state.whatsapp = '50377777777';
        renderFooter();
        expect(screen.getByRole('link', { name: 'Contacto' })).toHaveAttribute('href', '/#contacto');
    });

    it('sin contacto que mostrar (placeholder y sin numero) el enlace "Contacto" se oculta', () => {
        renderFooter();
        expect(screen.queryByRole('link', { name: 'Contacto' })).toBeNull();
    });

    it('con datos comerciales reales (IS_PLACEHOLDER false) el enlace se muestra aunque no haya numero', () => {
        state.placeholder = false;
        renderFooter();
        expect(screen.getByRole('link', { name: 'Contacto' })).toHaveAttribute('href', '/#contacto');
    });
});
