import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { BulkApproveResultModal } from './BulkApproveResultModal';
import { WebOrderError } from '../../../../services/orderService';
import type { BulkApproveResult } from './bulkApprove';

const result: BulkApproveResult = {
    approved: [{ id: 'a', orderNumber: 'PED-A' }, { id: 'c', orderNumber: 'PED-C' }],
    failed: [
        { ref: { id: 'b', orderNumber: 'PED-B' }, error: new WebOrderError('insufficient_stock', 'orders.web.insufficientStock', 'Mango L-77: pedido 9, disponible 2'), notApprovable: false },
        { ref: { id: 'l', orderNumber: 'PED-L' }, error: new WebOrderError('invalid_status', 'orders.list.legacyPendingReason'), notApprovable: true },
    ],
    aborted: false,
};

describe('BulkApproveResultModal', () => {
    it('renders nothing without a result', () => {
        render(<BulkApproveResultModal result={null} onClose={() => {}} />);
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('shows the "N aprobados, M fallidos" summary and per-order reasons', () => {
        render(<BulkApproveResultModal result={result} onClose={() => {}} />);
        const dialog = screen.getByRole('dialog');
        expect(within(dialog).getByText('2 aprobados, 2 fallidos')).toBeInTheDocument();
        expect(within(dialog).getByText('PED-B')).toBeInTheDocument();
        expect(within(dialog).getByText(/Mango L-77: pedido 9, disponible 2/)).toBeInTheDocument();
        expect(within(dialog).getByText('PED-L')).toBeInTheDocument();
        expect(within(dialog).getByText('No se puede aprobar desde aquí')).toBeInTheDocument();
    });

    it('is portaled to document.body and closes with the button', () => {
        const onClose = vi.fn();
        const { container } = render(<BulkApproveResultModal result={result} onClose={onClose} />);
        expect(container.contains(screen.getByRole('dialog'))).toBe(false);
        fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
        expect(onClose).toHaveBeenCalled();
    });

    it('notes when the process was aborted and hides the failures list when none failed', () => {
        render(<BulkApproveResultModal result={{ approved: [{ id: 'a', orderNumber: 'PED-A' }], failed: [], aborted: true }} onClose={() => {}} />);
        expect(screen.getByText('El proceso se detuvo antes de terminar.')).toBeInTheDocument();
        expect(screen.queryByRole('list')).not.toBeInTheDocument();
    });
});
