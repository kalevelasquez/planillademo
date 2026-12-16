import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { i18nMock } from '../../dispatch/dispatchTestUtils';

vi.mock('react-i18next', () => i18nMock());

import { UnassignedBanner } from './UnassignedBanner';

describe('UnassignedBanner (ACL-09)', () => {
    it('modo hidden y sin filtro: no renderiza nada', () => {
        const { container } = render(<UnassignedBanner mode="hidden" count={0} filtering={false} onAssignGroup={vi.fn()} onShowAll={vi.fn()} />);
        expect(container).toBeEmptyDOMElement();
    });

    it('modo some: titulo con el conteo y accion "Asignar en grupo"', () => {
        const onAssignGroup = vi.fn();
        render(<UnassignedBanner mode="some" count={4} filtering={false} onAssignGroup={onAssignGroup} onShowAll={vi.fn()} />);
        expect(screen.getByText('customers.list.banner.some|count=4')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'customers.list.banner.assignGroup' }));
        expect(onAssignGroup).toHaveBeenCalledTimes(1);
    });

    it('modo all: usa el copy "Ningun cliente tiene vendedor" y no el del conteo', () => {
        render(<UnassignedBanner mode="all" count={4} filtering={false} onAssignGroup={vi.fn()} onShowAll={vi.fn()} />);
        expect(screen.getByText('customers.list.banner.all')).toBeInTheDocument();
        expect(screen.queryByText(/banner\.some/)).toBeNull();
    });

    it('filtrando: muestra "Mostrando sin vendedor" con "Ver todos" y sin "Asignar en grupo"', () => {
        const onShowAll = vi.fn();
        render(<UnassignedBanner mode="some" count={4} filtering onAssignGroup={vi.fn()} onShowAll={onShowAll} />);
        expect(screen.getByText('customers.list.banner.showing')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'customers.list.banner.assignGroup' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'customers.list.banner.viewAll' }));
        expect(onShowAll).toHaveBeenCalledTimes(1);
    });

    it('filtrando aunque el modo pase a hidden (ya no quedan sin vendedor): sigue mostrando "Ver todos"', () => {
        render(<UnassignedBanner mode="hidden" count={0} filtering onAssignGroup={vi.fn()} onShowAll={vi.fn()} />);
        expect(screen.getByRole('button', { name: 'customers.list.banner.viewAll' })).toBeInTheDocument();
    });
});
