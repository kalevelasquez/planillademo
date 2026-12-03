import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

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

import { ContactSection } from './ContactSection';
import { BRAND, CONTACT } from '../../../../config/brand';

beforeEach(() => {
    state.placeholder = true;
    state.whatsapp = null;
});

describe('ContactSection', () => {
    it('placeholder + numero de la tienda: SOLO WhatsApp, con el wa.me del numero configurado', () => {
        state.whatsapp = '50377777777';
        render(<ContactSection />);
        expect(screen.getByRole('heading', { level: 2, name: 'Contacto comercial' })).toBeInTheDocument();
        const wa = screen.getByRole('link', { name: /^WhatsApp/ });
        expect(wa).toHaveAttribute('href', 'https://wa.me/50377777777');
        expect(wa).toHaveAttribute('target', '_blank');
        expect(wa).toHaveAttribute('rel', expect.stringContaining('noopener'));
        expect(screen.getAllByRole('link')).toHaveLength(1);
        expect(screen.queryByText(CONTACT.ADDRESS)).toBeNull();
        expect(screen.queryByRole('link', { name: /^Teléfono/ })).toBeNull();
        expect(screen.queryByRole('link', { name: new RegExp(CONTACT.SALES_EMAIL) })).toBeNull();
    });

    it('placeholder + sin numero (o cargando): no renderiza la seccion ni enlaces muertos', () => {
        const { container } = render(<ContactSection />);
        expect(container).toBeEmptyDOMElement();
        expect(screen.queryByRole('heading', { name: 'Contacto comercial' })).toBeNull();
        expect(screen.queryByRole('link')).toBeNull();
    });

    it('IS_PLACEHOLDER false: renderiza telefono, email y direccion (WhatsApp de la tienda si hay)', () => {
        state.placeholder = false;
        state.whatsapp = '50377777777';
        render(<ContactSection />);
        expect(screen.getByRole('link', { name: new RegExp(CONTACT.SALES_EMAIL) })).toHaveAttribute(
            'href',
            `mailto:${CONTACT.SALES_EMAIL}`,
        );
        expect(screen.getByRole('link', { name: /^Teléfono/ })).toHaveAttribute('href', `tel:+${CONTACT.SALES_PHONE}`);
        expect(screen.getByRole('link', { name: /^WhatsApp/ })).toHaveAttribute('href', 'https://wa.me/50377777777');
        expect(screen.getByText(CONTACT.ADDRESS)).toBeInTheDocument();
    });

    it('IS_PLACEHOLDER false sin numero de tienda: sin WhatsApp (nunca usa SALES_WHATSAPP) pero con el resto', () => {
        state.placeholder = false;
        render(<ContactSection />);
        expect(screen.queryByRole('link', { name: /^WhatsApp/ })).toBeNull();
        expect(screen.getByRole('link', { name: /^Teléfono/ })).toBeInTheDocument();
    });

    it('nunca expone el contacto interno de BRAND (email de soporte / telefono de bodega)', () => {
        state.placeholder = false;
        state.whatsapp = '50377777777';
        const { container } = render(<ContactSection />);
        expect(container.innerHTML).not.toContain(BRAND.SUPPORT_EMAIL);
        expect(container.innerHTML).not.toContain(BRAND.PHONE_BODEGA);
    });
});
