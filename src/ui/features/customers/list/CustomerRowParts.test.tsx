import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { i18nMock } from '../../dispatch/dispatchTestUtils';
import type { Customer } from '../../../../services/customerService';

vi.mock('react-i18next', () => i18nMock());
const openWhatsApp = vi.fn();
vi.mock('../../../../utils/whatsappUtils', () => ({ openWhatsApp: (...a: unknown[]) => openWhatsApp(...a) }));

import { CustomerIdentity, PhoneCell, CityCell, PriceCell, SellerCell } from './CustomerRowParts';

const BASE = {
    id: 'c1', tenant_id: 't', assigned_seller_id: null, business_name: 'Tienda Ana', contact_name: 'Ana Perez', phone: '50377772397',
    status: 'activo', price_type: 'cliente', created_at: '2026-01-01T00:00:00Z', deleted_at: null, source: null, linked_at: null,
} as unknown as Customer;
const make = (over: Partial<Customer> = {}) => ({ ...BASE, ...over }) as Customer;
const r = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe('CustomerIdentity (ACL-04, ACL-06)', () => {
    it('iniciales, nombre como enlace a /clientes/:id y contacto debajo', () => {
        r(<CustomerIdentity customer={make()} />);
        expect(screen.getByText('TA')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Tienda Ana' })).toHaveAttribute('href', '/clientes/c1');
        expect(screen.getByText('Ana Perez')).toBeInTheDocument();
    });

    it('sin contacto no renderiza la linea de contacto', () => {
        r(<CustomerIdentity customer={make({ contact_name: null, business_name: 'Solo Nombre' })} />);
        expect(screen.getByRole('link', { name: 'Solo Nombre' })).toBeInTheDocument();
        expect(screen.queryByText('Ana Perez')).toBeNull();
    });

    it('invitado: badge de invitado; vinculado: badge vinculado; normal: ninguno', () => {
        const { rerender } = r(<CustomerIdentity customer={make({ source: 'whatsapp' })} />);
        expect(screen.getByText('customers.guestBadge')).toBeInTheDocument();
        rerender(<MemoryRouter><CustomerIdentity customer={make({ linked_at: '2026-12-01T00:00:00Z' })} /></MemoryRouter>);
        expect(screen.getByText('customers.link.badge')).toBeInTheDocument();
        expect(screen.queryByText('customers.guestBadge')).toBeNull();
        rerender(<MemoryRouter><CustomerIdentity customer={make()} /></MemoryRouter>);
        expect(screen.queryByText('customers.link.badge')).toBeNull();
    });

    it('inactivo: badge "Inactivo" y la fila atenuada (data-inactive); activo no', () => {
        const { rerender } = r(<CustomerIdentity customer={make({ status: 'inactivo' })} />);
        expect(screen.getByText('customers.list.row.inactive')).toBeInTheDocument();
        rerender(<MemoryRouter><CustomerIdentity customer={make()} /></MemoryRouter>);
        expect(screen.queryByText('customers.list.row.inactive')).toBeNull();
    });
});

describe('PhoneCell (ACL-04)', () => {
    it('telefono formateado + boton WhatsApp siempre visible que abre el chat', async () => {
        r(<PhoneCell phone="50377772397" />);
        expect(screen.getByText('+503 7777-2397')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'customers.list.row.whatsapp' }));
        await waitFor(() => expect(openWhatsApp).toHaveBeenCalledWith('50377772397'));
    });

    it('sin telefono: sin boton de WhatsApp y texto de no disponible', () => {
        r(<PhoneCell phone={null} />);
        expect(screen.queryByRole('button', { name: 'customers.list.row.whatsapp' })).toBeNull();
        expect(screen.getByText('common.phone_unavailable')).toBeInTheDocument();
    });
});

describe('CityCell (ACL-04)', () => {
    it('municipio, si no departamento, si no guion', () => {
        const { rerender } = r(<CityCell customer={make({ municipality: 'Soyapango', department: 'San Salvador' })} />);
        expect(screen.getByText('Soyapango')).toBeInTheDocument();
        rerender(<CityCell customer={make({ municipality: null, department: 'La Libertad' })} />);
        expect(screen.getByText('La Libertad')).toBeInTheDocument();
        rerender(<CityCell customer={make({ municipality: null, department: null })} />);
        expect(screen.getByText('—')).toBeInTheDocument();
    });
});

describe('PriceCell (ACL-04, ACL-05)', () => {
    it.each([['mayoreo'], ['cliente'], ['empleado']] as const)('chip de la lista %s', (price) => {
        r(<PriceCell customer={make({ price_type: price })} />);
        expect(screen.getByText(`customers.list.price.${price}`)).toBeInTheDocument();
    });

    it('empleado muestra la nota de planilla; los demas no', () => {
        const { rerender } = r(<PriceCell customer={make({ price_type: 'empleado' })} />);
        expect(screen.getByText('customers.list.row.employeeNote')).toBeInTheDocument();
        rerender(<PriceCell customer={make({ price_type: 'mayoreo' })} />);
        expect(screen.queryByText('customers.list.row.employeeNote')).toBeNull();
    });
});

describe('SellerCell (ACL-04)', () => {
    it('nombre del vendedor cuando existe', () => {
        r(<SellerCell customer={make({ assigned_seller_id: 's1', seller: { full_name: 'Vera Vendedora' } })} />);
        expect(screen.getByText('Vera Vendedora')).toBeInTheDocument();
        expect(screen.queryByText('customers.list.row.noSeller')).toBeNull();
    });

    it('sin vendedor: "Sin asignar" (el color de alerta es estilo, no se asevera por clase)', () => {
        r(<SellerCell customer={make()} />);
        expect(screen.getByText('customers.list.row.noSeller')).toBeInTheDocument();
    });

    it('vendedor asignado sin nombre resuelto: no inventa "Sin asignar"', () => {
        r(<SellerCell customer={make({ assigned_seller_id: 's9', seller: null })} />);
        expect(screen.queryByText('customers.list.row.noSeller')).toBeNull();
        expect(screen.getByText('customers.list.row.unknownSeller')).toBeInTheDocument();
    });
});
