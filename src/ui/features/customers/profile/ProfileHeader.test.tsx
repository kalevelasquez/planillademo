import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';
import type { Customer } from '../../../../services/customerService';

vi.mock('react-i18next', () => i18nMock());

const openWhatsApp = vi.fn();
vi.mock('../../../../utils/whatsappUtils', () => ({ openWhatsApp: (p: string) => openWhatsApp(p) }));

import { ProfileHeader } from './ProfileHeader';

const base: Customer = {
    id: '11111111-1111-4111-8111-111111111111',
    tenant_id: 't1',
    assigned_seller_id: 's1',
    business_name: 'Tienda Don Pepe',
    contact_name: 'José Pérez',
    phone: '+50377772397',
    address: 'Calle 1 #2',
    department: 'San Salvador',
    municipality: 'Soyapango',
    status: 'activo',
    price_type: 'mayoreo',
    created_at: '2026-03-10T12:00:00.000Z',
    deleted_at: null,
    seller: { full_name: 'Ana Vendedora' },
};

describe('ProfileHeader', () => {
    beforeEach(() => openWhatsApp.mockReset());

    it('muestra nombre, estado, lista de precios, antigüedad, contacto, dirección y vendedor', () => {
        render(<ProfileHeader customer={base} cadence={null} />);
        expect(screen.getByRole('heading', { name: 'Tienda Don Pepe' })).toBeInTheDocument();
        expect(screen.getByText('customerProfile.status.activo')).toBeInTheDocument();
        expect(screen.getByText('customerProfile.price.mayoreo')).toBeInTheDocument();
        expect(screen.getByText(/customerProfile\.header\.since\|date=marzo de 2026/)).toBeInTheDocument();
        expect(screen.getByText('José Pérez')).toBeInTheDocument();
        expect(screen.getByText('Soyapango')).toBeInTheDocument();
        expect(screen.getByText('Calle 1 #2')).toBeInTheDocument();
        expect(screen.getByText('Ana Vendedora')).toBeInTheDocument();
    });

    it('cliente inactivo, sin dirección y sin vendedor: "Sin dirección" y "Sin asignar" en alerta', () => {
        render(<ProfileHeader customer={{ ...base, status: 'inactivo', department: null, municipality: null, address: null, seller: null, assigned_seller_id: null }} cadence={null} />);
        expect(screen.getByText('customerProfile.status.inactivo')).toBeInTheDocument();
        expect(screen.getByText('customerProfile.header.noAddress')).toBeInTheDocument();
        const unassigned = screen.getByText('customerProfile.header.unassigned');
        expect(unassigned.className).toContain('text-error');
    });

    it('invitado de WhatsApp muestra GuestBadge y vinculado muestra LinkedBadge', () => {
        const { rerender } = render(<ProfileHeader customer={{ ...base, source: 'whatsapp' }} cadence={null} />);
        expect(screen.queryByText('customers.link.badge')).not.toBeInTheDocument();
        expect(screen.getByText('customers.guestBadge')).toBeInTheDocument();
        rerender(<ProfileHeader customer={{ ...base, linked_at: '2026-04-01T00:00:00Z' }} cadence={null} />);
        expect(screen.getByText('customers.link.badge')).toBeInTheDocument();
    });

    it('subtitulo con cadencia: "cada N días" + día de la semana', () => {
        render(<ProfileHeader customer={base} cadence={{ days: 5, weekday: 2 }} />);
        expect(screen.getByText(/customerProfile\.cadence\.everyDays\|count=5/)).toBeInTheDocument();
        expect(screen.getByText(/customerProfile\.cadence\.onWeekday\|weekday=martes/)).toBeInTheDocument();
    });

    it('cadencia de 7 días usa "cada semana" y sin día de la semana no lo menciona', () => {
        render(<ProfileHeader customer={base} cadence={{ days: 7, weekday: null }} />);
        expect(screen.getByText(/customerProfile\.cadence\.everyWeek/)).toBeInTheDocument();
        expect(screen.queryByText(/onWeekday/)).not.toBeInTheDocument();
    });

    it('sin cadencia no aparece texto de compra recurrente', () => {
        render(<ProfileHeader customer={base} cadence={null} />);
        expect(screen.queryByText(/customerProfile\.cadence/)).not.toBeInTheDocument();
    });

    it('el teléfono abre WhatsApp', async () => {
        render(<ProfileHeader customer={base} cadence={null} />);
        fireEvent.click(screen.getByRole('button', { name: 'customerProfile.header.whatsapp' }));
        await waitFor(() => expect(openWhatsApp).toHaveBeenCalledWith('+50377772397'));
    });

    it('renderiza el slot de acciones', () => {
        render(<ProfileHeader customer={base} cadence={null} actions={<button>acc</button>} />);
        expect(screen.getByRole('button', { name: 'acc' })).toBeInTheDocument();
    });
});
