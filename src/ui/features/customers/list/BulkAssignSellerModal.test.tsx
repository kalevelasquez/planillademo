import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';
import type { Profile } from '../../../../services/tenantService';

vi.mock('react-i18next', () => i18nMock());

import { BulkAssignSellerModal } from './BulkAssignSellerModal';

const TARGETS = [
    { id: 'c1', business_name: 'Cliente Uno' },
    { id: 'c2', business_name: 'Cliente Dos' },
    { id: 'c3', business_name: 'Cliente Tres' },
];
const SELLERS = [
    { id: 's1', full_name: 'Vera Vendedora', role: 'vendedor' },
    { id: 's2', full_name: 'Adriana Admin', role: 'admin' },
] as unknown as Profile[];

const onClose = vi.fn();
const onFinished = vi.fn();
const assign = vi.fn();

const renderModal = (over: Record<string, unknown> = {}) =>
    render(<BulkAssignSellerModal isOpen targets={TARGETS} sellers={SELLERS} assign={assign} onClose={onClose} onFinished={onFinished} {...over} />);

const pick = (id: string) => fireEvent.change(screen.getByRole('combobox'), { target: { value: id } });
const confirm = () => screen.getByRole('button', { name: 'customers.list.bulk.confirm' });

beforeEach(() => {
    vi.clearAllMocks();
    assign.mockResolvedValue(undefined);
});

describe('BulkAssignSellerModal (ACL-10, D7)', () => {
    it('cerrado no renderiza', () => {
        renderModal({ isOpen: false });
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('muestra el conteo de clientes y solo ofrece vendedores con rol vendedor', () => {
        renderModal();
        expect(screen.getByText('customers.list.bulk.description|count=3')).toBeInTheDocument();
        expect(screen.getByRole('option', { name: 'Vera Vendedora' })).toBeInTheDocument();
        expect(screen.queryByRole('option', { name: 'Adriana Admin' })).toBeNull();
    });

    it('el vendedor es obligatorio: confirmar esta deshabilitado hasta elegir uno y no asigna nada', () => {
        renderModal();
        expect(confirm()).toBeDisabled();
        fireEvent.click(confirm());
        expect(assign).not.toHaveBeenCalled();
        pick('s1');
        expect(confirm()).toBeEnabled();
    });

    it('todo ok: asigna a cada cliente con el vendedor elegido y resume sin lista de fallos', async () => {
        renderModal();
        pick('s1');
        fireEvent.click(confirm());
        await waitFor(() => expect(screen.getByText('customers.list.bulk.summary|ok=3,failed=0')).toBeInTheDocument());
        expect(assign.mock.calls).toEqual([['c1', 's1'], ['c2', 's1'], ['c3', 's1']]);
        expect(screen.queryByText('customers.list.bulk.failedList')).toBeNull();
    });

    it('fallo parcial (el 2do): resumen "2 asignados, 1 fallo" y lista el nombre del que fallo', async () => {
        assign.mockImplementation(async (id: string) => { if (id === 'c2') throw new Error('rls'); });
        renderModal();
        pick('s1');
        fireEvent.click(confirm());
        await waitFor(() => expect(screen.getByText('customers.list.bulk.summaryOneFailed|ok=2')).toBeInTheDocument());
        expect(screen.getByText('customers.list.bulk.failedList')).toBeInTheDocument();
        expect(screen.getByText('Cliente Dos')).toBeInTheDocument();
        expect(screen.queryByText('Cliente Uno')).toBeNull();
    });

    it('varios fallos usan el resumen plural con ambos conteos', async () => {
        assign.mockRejectedValue(new Error('x'));
        renderModal();
        pick('s1');
        fireEvent.click(confirm());
        await waitFor(() => expect(screen.getByText('customers.list.bulk.summary|ok=0,failed=3')).toBeInTheDocument());
        expect(screen.getByText('Cliente Tres')).toBeInTheDocument();
    });

    it('muestra el progreso mientras corre', async () => {
        let release!: () => void;
        assign
            .mockResolvedValueOnce(undefined)
            .mockReturnValueOnce(new Promise<void>((r) => { release = r; }))
            .mockResolvedValue(undefined);
        renderModal();
        pick('s1');
        fireEvent.click(confirm());
        await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('customers.list.bulk.progress|done=1,total=3'));
        await act(async () => { release(); });
        await waitFor(() => expect(screen.getByText('customers.list.bulk.summary|ok=3,failed=0')).toBeInTheDocument());
    });

    it('cancelar antes de asignar cierra sin llamar al servicio ni a onFinished', () => {
        renderModal();
        fireEvent.click(screen.getByRole('button', { name: 'customers.list.bulk.cancel' }));
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(assign).not.toHaveBeenCalled();
        expect(onFinished).not.toHaveBeenCalled();
    });

    it('cerrar desde el resumen llama a onFinished con el resultado', async () => {
        assign.mockImplementation(async (id: string) => { if (id === 'c2') throw new Error('rls'); });
        renderModal();
        pick('s1');
        fireEvent.click(confirm());
        await waitFor(() => screen.getByRole('button', { name: 'customers.list.bulk.close' }));
        fireEvent.click(screen.getByRole('button', { name: 'customers.list.bulk.close' }));
        expect(onFinished).toHaveBeenCalledWith({ succeeded: 2, failed: [{ id: 'c2', name: 'Cliente Dos' }], aborted: false });
    });
});
