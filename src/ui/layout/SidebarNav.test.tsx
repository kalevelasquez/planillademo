import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import i18n from '../../config/i18n';
import { SidebarNav } from './SidebarNav';
import { BrandMark } from './BrandMark';
import { buildNavSections } from './navSections';
import { ROLES } from '../../config/constants';
import sidebarSource from './SidebarNav.tsx?raw';
import brandSource from './BrandMark.tsx?raw';

const PERMS = [
    'pedidos', 'despacho', 'inventario', 'clientes', 'planilla_empleados', 'usuarios',
    'roles', 'auditoria', 'monitoreo', 'reportes', 'config',
].map(resource => ({ resource, can_view: true }));

const sections = buildNavSections(PERMS, [ROLES.ADMIN]);

const Where = () => <div data-testid="where">{useLocation().pathname}</div>;

const setup = (path: string, props: Partial<React.ComponentProps<typeof SidebarNav>> = {}) =>
    render(
        <MemoryRouter initialEntries={[path]}>
            <SidebarNav sections={sections} badges={{}} {...props} />
            <Where />
        </MemoryRouter>,
    );

afterEach(async () => {
    await i18n.changeLanguage('es');
});

describe('SidebarNav', () => {
    it('renderiza titulos de seccion e items', () => {
        setup('/inicio');
        expect(screen.getByText('Operación')).toBeInTheDocument();
        expect(screen.getByText('Planilla')).toBeInTheDocument();
        expect(screen.getByText('Administración')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /Pedidos/ })).toHaveAttribute('href', '/pedidos');
        expect(screen.getByRole('link', { name: /Inicio/ })).toHaveAttribute('aria-current', 'page');
    });

    it('en /planilla/vacaciones expande Incidencias y marca Vacaciones activa', () => {
        setup('/planilla/vacaciones');
        const link = screen.getByRole('link', { name: /Vacaciones/ });
        expect(link).toHaveAttribute('aria-current', 'page');
        expect(screen.getByRole('button', { name: /Incidencias/ })).toHaveAttribute('aria-expanded', 'true');
        // Otro grupo sin ruta activa queda colapsado
        expect(screen.queryByRole('link', { name: /Cálculo de planilla/ })).not.toBeInTheDocument();
    });

    it('en una ruta sin hijos activos, Incidencias esta colapsado', () => {
        setup('/pedidos');
        expect(screen.getByRole('button', { name: /Incidencias/ })).toHaveAttribute('aria-expanded', 'false');
        expect(screen.queryByRole('link', { name: /Vacaciones/ })).not.toBeInTheDocument();
    });

    it('padre toggle-only expande/colapsa sin navegar', () => {
        setup('/pedidos');
        const toggle = screen.getByRole('button', { name: /Incidencias/ });
        fireEvent.click(toggle);
        expect(screen.getByRole('link', { name: /Vacaciones/ })).toBeInTheDocument();
        expect(screen.getByTestId('where')).toHaveTextContent('/pedidos');
        fireEvent.click(toggle);
        expect(screen.queryByRole('link', { name: /Vacaciones/ })).not.toBeInTheDocument();
        expect(screen.getByTestId('where')).toHaveTextContent('/pedidos');
    });

    it('el toggle manual vence al auto-expandido por ruta', () => {
        setup('/planilla/vacaciones');
        fireEvent.click(screen.getByRole('button', { name: /Incidencias/ }));
        expect(screen.queryByRole('link', { name: /Vacaciones/ })).not.toBeInTheDocument();
    });

    it('padre con path: link navega y su boton expande', () => {
        setup('/pedidos');
        expect(screen.getByRole('link', { name: /Historial y reportes/ })).toHaveAttribute('href', '/planilla/historial');
        fireEvent.click(screen.getByRole('button', { name: /Historial y reportes/ }));
        expect(screen.getByRole('link', { name: /Cálculo de planilla/ })).toBeInTheDocument();
    });

    it('/planilla/historial activa el padre y no Quincenas (end)', () => {
        setup('/planilla/historial');
        expect(screen.getByRole('link', { name: /Historial y reportes/ })).toHaveAttribute('aria-current', 'page');
        expect(screen.getByRole('link', { name: /Quincenas/ })).not.toHaveAttribute('aria-current');
    });

    it('badge visible con conteo 5 y oculto con 0; 120 -> 99+', () => {
        setup('/inicio', { badges: { pendingOrders: 5, toDispatch: 0 } });
        expect(within(screen.getByRole('link', { name: /Pedidos/ })).getByText('5')).toBeInTheDocument();
        expect(within(screen.getByRole('link', { name: /Despacho/ })).queryByText('0')).not.toBeInTheDocument();
        expect(within(screen.getByRole('link', { name: /Despacho/ })).queryByTestId('nav-badge')).not.toBeInTheDocument();
    });

    it('badge con mas de 99 muestra 99+', () => {
        setup('/inicio', { badges: { toDispatch: 120 } });
        expect(within(screen.getByRole('link', { name: /Despacho/ })).getByText('99+')).toBeInTheDocument();
    });

    it('cambia de idioma a en', async () => {
        await i18n.changeLanguage('en');
        setup('/inicio');
        expect(screen.getByText('Operations')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /Orders/ })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /Home/ })).toBeInTheDocument();
    });

    it('onNavigate se llama al clicar un link', () => {
        const onNavigate = vi.fn();
        setup('/inicio', { onNavigate });
        fireEvent.click(screen.getByRole('link', { name: /Pedidos/ }));
        expect(onNavigate).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('where')).toHaveTextContent('/pedidos');
    });

    it('item activo: relleno lime con texto oscuro; nunca text-accent-lime', () => {
        setup('/pedidos');
        const active = screen.getByRole('link', { name: /Pedidos/ });
        expect(active.className).toContain('bg-accent-lime');
        expect(active.className).toContain('text-sidebar');
        expect(sidebarSource).not.toMatch(/text-accent-lime/);
        expect(brandSource).not.toMatch(/text-accent-lime/);
    });
});

describe('BrandMark', () => {
    it('muestra la T en cuadro lime y Teknergy en fuente display', () => {
        render(<BrandMark />);
        const t = screen.getByText('T');
        expect(t.className).toContain('bg-accent-lime');
        expect(t.className).toContain('text-sidebar');
        const name = screen.getByText('Teknergy');
        expect(name.className).toContain('font-display');
    });
});
