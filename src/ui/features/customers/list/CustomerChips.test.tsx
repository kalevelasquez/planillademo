import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';

vi.mock('react-i18next', () => i18nMock());

import { CustomerChips } from './CustomerChips';

const COUNTS = { all: 11, mayoreo: 5, cliente: 5, empleado: 1, inactive: 2, unassigned: 3, eligible: 9 };

describe('CustomerChips (ACL-02)', () => {
    it('muestra los 5 chips con el conteo global de cada uno', () => {
        render(<CustomerChips selected="" counts={COUNTS} error={false} onChange={vi.fn()} />);
        expect(screen.getByRole('button', { name: /customers\.list\.chips\.all/ })).toHaveTextContent('11');
        expect(screen.getByRole('button', { name: /customers\.list\.chips\.mayoreo/ })).toHaveTextContent('5');
        expect(screen.getByRole('button', { name: /customers\.list\.chips\.empleado/ })).toHaveTextContent('1');
        expect(screen.getByRole('button', { name: /customers\.list\.chips\.inactivos/ })).toHaveTextContent('2');
    });

    it('el chip inactivos lee inactive y no unassigned (cada chip su conteo)', () => {
        render(<CustomerChips selected="" counts={{ ...COUNTS, inactive: 7, unassigned: 99 }} error={false} onChange={vi.fn()} />);
        expect(screen.getByRole('button', { name: /customers\.list\.chips\.inactivos/ })).toHaveTextContent('7');
        expect(screen.queryByText('99')).toBeNull();
    });

    it('sin conteos (cargando) o con error muestra "—" en todos', () => {
        const { rerender } = render(<CustomerChips selected="" counts={null} error={false} onChange={vi.fn()} />);
        expect(screen.getAllByText('—')).toHaveLength(5);
        rerender(<CustomerChips selected="" counts={null} error onChange={vi.fn()} />);
        expect(screen.getAllByText('—')).toHaveLength(5);
    });

    it('single-select: marca el chip activo y notifica el otro con su valor', () => {
        const onChange = vi.fn();
        render(<CustomerChips selected="mayoreo" counts={COUNTS} error={false} onChange={onChange} />);
        expect(screen.getByRole('button', { name: /chips\.mayoreo/ })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByRole('button', { name: /chips\.cliente/ })).toHaveAttribute('aria-pressed', 'false');
        fireEvent.click(screen.getByRole('button', { name: /chips\.inactivos/ }));
        expect(onChange).toHaveBeenCalledWith('inactivos');
        fireEvent.click(screen.getByRole('button', { name: /chips\.all/ }));
        expect(onChange).toHaveBeenCalledWith('');
    });
});
