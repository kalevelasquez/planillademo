import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { Customer } from '../../../../services/customerService';

const navigate = vi.fn();
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<typeof import('react-router-dom')>()), useNavigate: () => navigate }));
vi.mock('../../../../services/orderService', async (orig) => ({
    ...(await orig<typeof import('../../../../services/orderService')>()),
    orderService: {
        getCustomerStats: vi.fn().mockResolvedValue({ total_orders: 0, total_amount: 0, avg_ticket: 0 }),
        getOrders: vi.fn().mockResolvedValue({ data: [], count: 0 }),
    },
}));

import { CustomerHistoryModal } from './CustomerHistoryModal';

const customer = { id: 'c-1', tenant_id: 't', business_name: 'Tienda' } as unknown as Customer;

describe('CustomerHistoryModal - enlace "Ver perfil" (R5a D16)', () => {
    beforeEach(() => navigate.mockClear());

    it('muestra "Ver perfil" aun sin pedidos y navega a /clientes/:id cerrando el modal', async () => {
        const onClose = vi.fn();
        render(<CustomerHistoryModal customer={customer} isOpen onClose={onClose} />);
        const btn = await screen.findByRole('button', { name: /Ver perfil/ });
        await waitFor(() => expect(screen.queryByText('Cargando historial...')).not.toBeInTheDocument());
        fireEvent.click(btn);
        expect(onClose).toHaveBeenCalled();
        expect(navigate).toHaveBeenCalledWith('/clientes/c-1');
    });
});
