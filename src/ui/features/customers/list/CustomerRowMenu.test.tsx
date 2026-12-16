import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';
import type { Customer } from '../../../../services/customerService';

vi.mock('react-i18next', () => i18nMock());

const perms = { isAdmin: true, isSupervisor: false, canAssignSeller: true };
vi.mock('../../../../hooks/usePermissions', () => ({ usePermissions: () => perms }));

const startLink = vi.fn();
const startUnlink = vi.fn();
let isLinked = false;
const flowArgs = vi.fn();
vi.mock('../components/useCustomerLinkFlow', () => ({
    useCustomerLinkFlow: (...a: unknown[]) => {
        flowArgs(...a);
        return { isLinked, startLink, startUnlink, modals: <div data-testid="link-modals" /> };
    },
}));

import { CustomerRowMenu } from './CustomerRowMenu';

const customer = {
    id: 'c1', business_name: 'Tienda Ana', status: 'activo', price_type: 'cliente', source: null, auth_user_id: null, linked_at: null,
} as unknown as Customer;

const actions = {
    onOrder: vi.fn(), onAssign: vi.fn(), onHistory: vi.fn(), onEdit: vi.fn(), onStatus: vi.fn(), onLinkChanged: vi.fn(),
};
const open = () => fireEvent.click(screen.getByRole('button', { name: /customers\.list\.row\.menuLabel/ }));
const item = (key: string) => screen.queryByRole('menuitem', { name: `customers.list.menu.${key}` });

beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(perms, { isAdmin: true, isSupervisor: false, canAssignSeller: true });
    isLinked = false;
});

describe('CustomerRowMenu (ACL-07, ACL-08, D12)', () => {
    it('admin con cliente activo: todas las acciones, Desactivar al final', () => {
        render(<CustomerRowMenu customer={customer} presentation="popover" {...actions} />);
        open();
        for (const k of ['order', 'assign', 'history', 'edit', 'link', 'deactivate']) expect(item(k)).toBeInTheDocument();
        expect(item('reactivate')).toBeNull();
        expect(item('unlink')).toBeNull();
    });

    it('cada accion invoca su callback con el cliente', () => {
        render(<CustomerRowMenu customer={customer} presentation="popover" {...actions} />);
        open(); fireEvent.click(item('order')!);
        expect(actions.onOrder).toHaveBeenCalledWith(customer);
        open(); fireEvent.click(item('assign')!);
        expect(actions.onAssign).toHaveBeenCalledWith(customer);
        open(); fireEvent.click(item('history')!);
        expect(actions.onHistory).toHaveBeenCalledWith(customer);
        open(); fireEvent.click(item('edit')!);
        expect(actions.onEdit).toHaveBeenCalledWith(customer);
    });

    it('Desactivar pide el cambio a inactivo; en un cliente inactivo, Reactivar pide activo', () => {
        const { unmount } = render(<CustomerRowMenu customer={customer} presentation="popover" {...actions} />);
        open(); fireEvent.click(item('deactivate')!);
        expect(actions.onStatus).toHaveBeenCalledWith(customer, 'inactivo');
        unmount();
        const inactive = { ...customer, status: 'inactivo' } as Customer;
        render(<CustomerRowMenu customer={inactive} presentation="popover" {...actions} />);
        open();
        expect(item('deactivate')).toBeNull();
        fireEvent.click(item('reactivate')!);
        expect(actions.onStatus).toHaveBeenLastCalledWith(inactive, 'activo');
    });

    it('Vincular / Desvincular delegan en el flujo de vinculo del cliente', () => {
        const { unmount } = render(<CustomerRowMenu customer={customer} presentation="popover" {...actions} />);
        open(); fireEvent.click(item('link')!);
        expect(startLink).toHaveBeenCalledTimes(1);
        unmount();
        isLinked = true;
        render(<CustomerRowMenu customer={{ ...customer, linked_at: '2026-12-01T00:00:00Z' } as Customer} presentation="popover" {...actions} />);
        open(); fireEvent.click(item('unlink')!);
        expect(startUnlink).toHaveBeenCalledTimes(1);
    });

    it('el flujo de vinculo recibe onChanged y sus modales se montan junto al menu', () => {
        render(<CustomerRowMenu customer={customer} presentation="popover" {...actions} />);
        expect(flowArgs).toHaveBeenCalledWith(customer, { onChanged: actions.onLinkChanged });
        expect(screen.getByTestId('link-modals')).toBeInTheDocument();
    });

    it('vendedor (sin permisos): sin Asignar ni Vincular', () => {
        Object.assign(perms, { isAdmin: false, isSupervisor: false, canAssignSeller: false });
        render(<CustomerRowMenu customer={customer} presentation="popover" {...actions} />);
        open();
        expect(item('assign')).toBeNull();
        expect(item('link')).toBeNull();
        expect(item('order')).toBeInTheDocument();
        expect(item('edit')).toBeInTheDocument();
    });

    it('presentation controla popover vs bottom sheet', () => {
        const { unmount } = render(<CustomerRowMenu customer={customer} presentation="popover" {...actions} />);
        open();
        expect(screen.getByRole('menu')).toHaveAttribute('data-presentation', 'popover');
        unmount();
        render(<CustomerRowMenu customer={customer} presentation="sheet" {...actions} />);
        open();
        expect(screen.getByRole('menu')).toHaveAttribute('data-presentation', 'sheet');
    });
});
