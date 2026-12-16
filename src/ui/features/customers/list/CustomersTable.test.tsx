import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { i18nMock } from '../../dispatch/dispatchTestUtils';
import type { Customer } from '../../../../services/customerService';

vi.mock('react-i18next', () => i18nMock());
vi.mock('./CustomerRowMenu', () => ({
    CustomerRowMenu: ({ customer, presentation }: { customer: Customer; presentation: string }) => (
        <button data-testid={`menu-${customer.id}`} data-presentation={presentation}>menu</button>
    ),
}));

import { CustomersTable } from './CustomersTable';
import { CustomerCards } from './CustomerCards';

const make = (id: string, name: string, over: Partial<Customer> = {}) => ({
    id, tenant_id: 't', assigned_seller_id: null, business_name: name, contact_name: 'Contacto', phone: '50377772397',
    status: 'activo', price_type: 'cliente', created_at: '2026-01-01T00:00:00Z', deleted_at: null, source: null, ...over,
}) as unknown as Customer;

const ROWS = [
    make('c1', 'Tienda Ana', { municipality: 'Soyapango', price_type: 'mayoreo', seller: { full_name: 'Vera' } as never, assigned_seller_id: 's1' }),
    make('g1', 'Invitada Gina', { source: 'whatsapp' }),
    make('i1', 'Tienda Inactiva', { status: 'inactivo' }),
];
const rowActions = { onOrder: vi.fn(), onAssign: vi.fn(), onHistory: vi.fn(), onEdit: vi.fn(), onStatus: vi.fn(), onLinkChanged: vi.fn() };
const onToggle = vi.fn();
const onToggleAll = vi.fn();

const renderTable = (over: Record<string, unknown> = {}) =>
    render(
        <MemoryRouter>
            <CustomersTable customers={ROWS} selectable selectedIds={new Set()} onToggle={onToggle} onToggleAll={onToggleAll} rowActions={rowActions} {...over} />
        </MemoryRouter>,
    );

beforeEach(() => vi.clearAllMocks());

describe('CustomersTable (ACL-04, ACL-10)', () => {
    it('una fila por cliente con ciudad, lista, vendedor y menu en popover', () => {
        renderTable();
        expect(screen.getAllByRole('row')).toHaveLength(1 + ROWS.length); // + encabezado
        const row = screen.getByRole('link', { name: 'Tienda Ana' }).closest('tr')!;
        expect(within(row).getByText('Soyapango')).toBeInTheDocument();
        expect(within(row).getByText('customers.list.price.mayoreo')).toBeInTheDocument();
        expect(within(row).getByText('Vera')).toBeInTheDocument();
        expect(within(row).getByTestId('menu-c1')).toHaveAttribute('data-presentation', 'popover');
    });

    it('con permiso hay columna de checkboxes; sin permiso no hay ninguno', () => {
        const { unmount } = renderTable();
        expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0);
        unmount();
        renderTable({ selectable: false });
        expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    });

    it('marcar una fila notifica su id; el invitado esta deshabilitado y no es seleccionable', () => {
        renderTable();
        fireEvent.click(screen.getByRole('checkbox', { name: 'customers.list.row.select|name=Tienda Ana' }));
        expect(onToggle).toHaveBeenCalledWith('c1');
        const guest = screen.getByRole('checkbox', { name: 'customers.list.row.select|name=Invitada Gina' });
        expect(guest).toBeDisabled();
        fireEvent.click(guest);
        expect(onToggle).not.toHaveBeenCalledWith('g1');
    });

    it('seleccionar todos notifica; queda marcado solo si TODOS los elegibles estan seleccionados', () => {
        const { unmount } = renderTable({ selectedIds: new Set(['c1']) });
        const all = () => screen.getByRole('checkbox', { name: 'customers.list.selectAll' }) as HTMLInputElement;
        expect(all().checked).toBe(false);
        fireEvent.click(all());
        expect(onToggleAll).toHaveBeenCalledTimes(1);
        unmount();
        renderTable({ selectedIds: new Set(['c1', 'i1']) }); // g1 (invitado) no cuenta
        expect(all().checked).toBe(true);
    });

    it('fila inactiva atenuada (data-inactive) con badge; la activa no', () => {
        renderTable();
        expect(screen.getByRole('link', { name: 'Tienda Inactiva' }).closest('tr')).toHaveAttribute('data-inactive', 'true');
        expect(screen.getByRole('link', { name: 'Tienda Ana' }).closest('tr')).toHaveAttribute('data-inactive', 'false');
        expect(screen.getAllByText('customers.list.row.inactive')).toHaveLength(1);
    });
});

describe('CustomerCards (ACL-11)', () => {
    const renderCards = (over: Record<string, unknown> = {}) =>
        render(
            <MemoryRouter>
                <CustomerCards customers={ROWS} selectable selectedIds={new Set()} onToggle={onToggle} onToggleAll={onToggleAll} rowActions={rowActions} {...over} />
            </MemoryRouter>,
        );

    it('una tarjeta por cliente, sin tabla, con el menu como bottom sheet', () => {
        renderCards();
        expect(screen.queryByRole('table')).toBeNull();
        expect(screen.getByRole('link', { name: 'Tienda Ana' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Invitada Gina' })).toBeInTheDocument();
        expect(screen.getByTestId('menu-c1')).toHaveAttribute('data-presentation', 'sheet');
    });

    it('checkbox por tarjeta con permiso; el invitado deshabilitado; sin permiso ninguno', () => {
        const { unmount } = renderCards();
        fireEvent.click(screen.getByRole('checkbox', { name: 'customers.list.row.select|name=Tienda Ana' }));
        expect(onToggle).toHaveBeenCalledWith('c1');
        expect(screen.getByRole('checkbox', { name: 'customers.list.row.select|name=Invitada Gina' })).toBeDisabled();
        unmount();
        renderCards({ selectable: false });
        expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    });

    it('seleccionar todos en moviles notifica', () => {
        renderCards();
        fireEvent.click(screen.getByRole('checkbox', { name: 'customers.list.selectAll' }));
        expect(onToggleAll).toHaveBeenCalledTimes(1);
    });
});
