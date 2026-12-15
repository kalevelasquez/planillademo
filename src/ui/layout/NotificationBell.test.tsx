import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
    getTodas: vi.fn(),
    marcarLeida: vi.fn(),
    profile: { id: 'u1', tenant_id: 't1', role: 'admin', roles: ['admin'] } as any,
}));

vi.mock('../../config/supabaseClient', () => {
    const channel: any = { on: () => channel, subscribe: () => channel };
    return { supabase: { channel: () => channel, removeChannel: vi.fn() } };
});
vi.mock('../../store/authStore', () => ({ useAuthStore: () => ({ profile: mocks.profile }) }));
vi.mock('../../services/notificacionesService', () => ({
    notificacionesService: {
        getTodas: mocks.getTodas,
        marcarLeida: mocks.marcarLeida,
        marcarTodasLeidas: vi.fn().mockResolvedValue(undefined),
    },
}));

import { NotificationBell } from './NotificationBell';
import { useNotificationStore } from '../../store/notificationStore';

const Where = () => {
    const loc = useLocation();
    return <div data-testid="where">{`${loc.pathname}${loc.search}`}</div>;
};

const renderBell = () =>
    render(
        <MemoryRouter initialEntries={['/inicio']}>
            <NotificationBell />
            <Routes><Route path="*" element={<Where />} /></Routes>
        </MemoryRouter>,
    );

const seed = (tipo: string, referencia: string | null, titulo = 'titulo db') => ({
    id: `n-${tipo}`, titulo, mensaje: 'mensaje', tipo, referencia_id: referencia, created_at: '2026-12-02T10:00:00Z', leida: false,
});

beforeEach(() => {
    vi.clearAllMocks();
    useNotificationStore.setState({ notifications: [], unreadCount: 0 });
    mocks.marcarLeida.mockResolvedValue(undefined);
});

describe('NotificationBell - pedido_web (D2.4)', () => {
    it('click en una notificacion pedido_web navega a /pedidos?tab=por-aprobar y la marca leida en BD', async () => {
        mocks.getTodas.mockResolvedValue([seed('pedido_web', 'order-1')]);
        renderBell();
        await userEvent.click(screen.getByRole('button'));
        await userEvent.click(await screen.findByText('mensaje'));
        expect(screen.getByTestId('where')).toHaveTextContent('/pedidos?tab=por-aprobar');
        expect(mocks.marcarLeida).toHaveBeenCalledWith('n-pedido_web');
    });

    it('pedido_web navega a Por aprobar aunque no tenga referencia', async () => {
        mocks.getTodas.mockResolvedValue([seed('pedido_web', null)]);
        renderBell();
        await userEvent.click(screen.getByRole('button'));
        await userEvent.click(await screen.findByText('mensaje'));
        expect(screen.getByTestId('where')).toHaveTextContent('/pedidos?tab=por-aprobar');
    });

    it('muestra el titulo traducido notifications.pedido_web.title', async () => {
        mocks.getTodas.mockResolvedValue([seed('pedido_web', 'order-1', 'Nuevo pedido web: PED-9')]);
        renderBell();
        await userEvent.click(screen.getByRole('button'));
        expect(await screen.findByText('Nuevo pedido web')).toBeInTheDocument();
    });
});

describe('NotificationBell - regresion', () => {
    it('order_approved sigue navegando al detalle /pedidos/:id', async () => {
        mocks.getTodas.mockResolvedValue([seed('order_approved', 'o9')]);
        renderBell();
        await userEvent.click(screen.getByRole('button'));
        await userEvent.click(await screen.findByText('mensaje'));
        expect(screen.getByTestId('where')).toHaveTextContent('/pedidos/o9');
    });

    it('quincena sigue navegando al historial', async () => {
        mocks.getTodas.mockResolvedValue([seed('quincena_rechazada', 'q1')]);
        renderBell();
        await userEvent.click(screen.getByRole('button'));
        await userEvent.click(await screen.findByText('mensaje'));
        expect(screen.getByTestId('where')).toHaveTextContent('/planilla/historial/q1');
    });

    it('un tipo desconocido no navega', async () => {
        mocks.getTodas.mockResolvedValue([seed('system', 'x')]);
        renderBell();
        await userEvent.click(screen.getByRole('button'));
        await userEvent.click(await screen.findByText('mensaje'));
        expect(screen.getByTestId('where')).toHaveTextContent('/inicio');
    });
});
