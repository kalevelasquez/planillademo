import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { BulkActionBar } from './BulkActionBar';

describe('BulkActionBar', () => {
    it('renders nothing without selection or progress', () => {
        const { container } = render(<BulkActionBar count={0} actions={[]} />);
        expect(container).toBeEmptyDOMElement();
    });

    it('shows the plural count and renders every action from actions[]', () => {
        const a = vi.fn();
        const b = vi.fn();
        render(
            <BulkActionBar
                count={3}
                actions={[
                    { id: 'approve', label: 'Aprobar seleccionados', onClick: a },
                    { id: 'assign', label: 'Asignar vendedor', onClick: b },
                ]}
            />
        );
        expect(screen.getByText('3 pedidos seleccionados')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Aprobar seleccionados' }));
        fireEvent.click(screen.getByRole('button', { name: 'Asignar vendedor' }));
        expect(a).toHaveBeenCalledTimes(1);
        expect(b).toHaveBeenCalledTimes(1);
    });

    it('singular count and clear selection', () => {
        const onClear = vi.fn();
        render(<BulkActionBar count={1} actions={[]} onClear={onClear} />);
        expect(screen.getByText('1 pedido seleccionado')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Limpiar selección' }));
        expect(onClear).toHaveBeenCalled();
    });

    it('disabled actions do not fire', () => {
        const onClick = vi.fn();
        render(<BulkActionBar count={2} actions={[{ id: 'x', label: 'X', onClick, disabled: true }]} />);
        fireEvent.click(screen.getByRole('button', { name: 'X' }));
        expect(onClick).not.toHaveBeenCalled();
    });

    it('shows progress with a stop button while running and disables actions', () => {
        const onAbort = vi.fn();
        render(
            <BulkActionBar count={3} actions={[{ id: 'approve', label: 'Aprobar seleccionados', onClick: vi.fn() }]}
                progress={{ done: 1, total: 3 }} isRunning onAbort={onAbort} />
        );
        expect(screen.getByText('Aprobando 1 de 3...')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Aprobar seleccionados' })).toBeDisabled();
        fireEvent.click(screen.getByRole('button', { name: 'Detener' }));
        expect(onAbort).toHaveBeenCalled();
    });

    it('sits above the mobile bottom nav and is static on desktop', () => {
        render(<BulkActionBar count={2} actions={[]} />);
        const bar = screen.getByTestId('bulk-action-bar');
        expect(bar.className).toContain('fixed');
        expect(bar.className).toContain('bottom-16');
        expect(bar.className).toContain('md:static');
    });
});
