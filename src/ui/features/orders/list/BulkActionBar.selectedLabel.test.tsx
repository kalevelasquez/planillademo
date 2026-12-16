import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';

vi.mock('react-i18next', () => i18nMock());

import { BulkActionBar } from './BulkActionBar';

describe('BulkActionBar - selectedLabel (R4b: reutilizable fuera de pedidos)', () => {
    it('sin selectedLabel usa el texto de pedidos (comportamiento previo)', () => {
        render(<BulkActionBar count={2} actions={[]} />);
        expect(screen.getByText('orders.list.bulk.selected|count=2')).toBeInTheDocument();
    });

    it('con selectedLabel muestra ese texto y NO el de pedidos', () => {
        render(<BulkActionBar count={2} actions={[]} selectedLabel="2 clientes seleccionados" />);
        expect(screen.getByText('2 clientes seleccionados')).toBeInTheDocument();
        expect(screen.queryByText(/orders\.list\.bulk\.selected/)).toBeNull();
    });
});
