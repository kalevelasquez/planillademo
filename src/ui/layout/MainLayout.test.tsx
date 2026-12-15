import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
    profile: { id: 'u1', tenant_id: 't1', role: 'admin', roles: ['admin'] } as { id: string; tenant_id: string; role: string; roles: string[] },
    getMyPermissions: vi.fn(),
    countByStatus: vi.fn(),
}));

vi.mock('../../store/authStore', () => ({ useAuthStore: () => ({ profile: mocks.profile }) }));
vi.mock('../../services/permissionService', () => ({
    permissionService: { getMyPermissions: mocks.getMyPermissions },
}));
vi.mock('../../services/orderService', () => ({
    orderService: { countByStatus: mocks.countByStatus },
}));
vi.mock('./NotificationBell', () => ({ NotificationBell: () => <div data-testid="bell" /> }));
vi.mock('./UserMenu', () => ({ UserMenu: () => <div data-testid="user-menu" /> }));

import { MainLayout } from './MainLayout';

const perms = (...resources: string[]) => resources.map(resource => ({ resource, can_view: true }));
const ALL = perms('pedidos', 'despacho', 'inventario', 'clientes', 'planilla_empleados', 'usuarios', 'roles', 'auditoria', 'monitoreo', 'reportes', 'config');

const renderLayout = (path = '/pedidos') =>
    render(
        <MemoryRouter initialEntries={[path]}>
            <MainLayout><div data-testid="content">contenido</div></MainLayout>
        </MemoryRouter>,
    );

const sidebar = () => document.querySelector('aside') as HTMLElement;
const openDrawer = () => fireEvent.click(screen.getByRole('button', { name: 'Más' }));

beforeEach(() => {
    mocks.getMyPermissions.mockReset().mockResolvedValue(ALL);
    mocks.countByStatus.mockReset().mockImplementation(async (_t: string, s: string) => (s === 'Pending' ? 4 : s === 'Approved' ? 7 : 2));
});

describe('MainLayout', () => {
    it('theme-panel en <html> mientras esta montado y se quita al desmontar', async () => {
        const { unmount, container } = renderLayout();
        expect(document.documentElement.classList.contains('theme-panel')).toBe(true);
        expect(container.querySelector('.theme-panel')).toBeNull();
        await screen.findByText('Auditoría');
        unmount();
        expect(document.documentElement.classList.contains('theme-panel')).toBe(false);
    });

    it('sidebar oscuro con marca, nav, badges y enlace a la tienda; topbar con breadcrumb', async () => {
        renderLayout('/pedidos');
        const aside = sidebar();
        expect(aside.className).toContain('bg-sidebar');
        expect(within(aside).getByText('Teknergy')).toBeInTheDocument();
        expect(await within(aside).findByRole('link', { name: /Auditoría/ })).toBeInTheDocument();
        expect(within(aside).getByRole('link', { name: /Tienda en línea/ })).toBeInTheDocument();
        await waitFor(() => expect(within(within(aside).getByRole('link', { name: /Pedidos/ })).getByText('4')).toBeInTheDocument());
        expect(within(within(aside).getByRole('link', { name: /Despacho/ })).getByText('9')).toBeInTheDocument();
        // breadcrumb: Teknergy / Pedidos
        expect(screen.getByRole('navigation', { name: 'Teknergy' })).toHaveTextContent('Pedidos');
        expect(screen.getByTestId('content')).toBeInTheDocument();
        expect(screen.getByTestId('bell')).toBeInTheDocument();
    });

    it('el titulo/breadcrumb sigue la ruta (traducido)', async () => {
        renderLayout('/planilla/vacaciones');
        await screen.findByRole('link', { name: /Auditoría/ });
        expect(screen.getByRole('navigation', { name: 'Teknergy' })).toHaveTextContent('Vacaciones');
    });

    it('drawer movil lista los mismos items visibles que el sidebar (no primarios)', async () => {
        renderLayout('/pedidos');
        await within(sidebar()).findByRole('link', { name: /Auditoría/ });
        openDrawer();
        const drawer = screen.getByRole('dialog');
        expect(within(drawer).getByRole('link', { name: /Auditoría/ })).toBeInTheDocument();
        expect(within(drawer).getByRole('link', { name: /Empleados/ })).toBeInTheDocument();
        expect(within(drawer).getByRole('link', { name: /Tienda en línea/ })).toBeInTheDocument();
        // primarios viven en el bottom nav, no en el drawer
        expect(within(drawer).queryByRole('link', { name: /Pedidos/ })).not.toBeInTheDocument();
        expect(within(screen.getByTestId('bottom-nav')).getByRole('link', { name: /Pedidos/ })).toBeInTheDocument();
        fireEvent.click(within(drawer).getByRole('button', { name: 'Cerrar menú' }));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('item sin permiso ausente en sidebar, bottom nav y drawer', async () => {
        mocks.getMyPermissions.mockResolvedValue(perms('pedidos', 'auditoria'));
        mocks.profile = { id: 'u1', tenant_id: 't1', role: 'vendedor', roles: ['vendedor'] };
        renderLayout('/pedidos');
        await within(sidebar()).findByRole('link', { name: /Auditoría/ });
        expect(within(sidebar()).queryByRole('link', { name: /Despacho/ })).not.toBeInTheDocument();
        expect(within(screen.getByTestId('bottom-nav')).queryByRole('link', { name: /Despacho/ })).not.toBeInTheDocument();
        openDrawer();
        expect(within(screen.getByRole('dialog')).queryByRole('link', { name: /Despacho/ })).not.toBeInTheDocument();
        expect(within(screen.getByRole('dialog')).getByRole('link', { name: /Auditoría/ })).toBeInTheDocument();
        mocks.profile = { id: 'u1', tenant_id: 't1', role: 'admin', roles: ['admin'] };
    });
});
