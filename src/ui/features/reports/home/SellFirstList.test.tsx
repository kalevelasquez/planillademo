import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { i18nMock } from '../../dispatch/dispatchTestUtils';

vi.mock('react-i18next', () => i18nMock());

import { SellFirstList } from './SellFirstList';
import type { OldestLotRow } from '../../../../services/productService';
import type { HomeQueryResult } from './useHomeQuery';

// Hoy (SV) = 2026-12-14; el chip cuenta dias calendario desde entry_date.
const NOW = new Date(2026, 11, 14, 12, 0, 0);

const lot = (over: Partial<OldestLotRow> = {}): OldestLotRow => ({
    id: 'l1', name: 'Aguacate Hass', caliber: null, quality: null, image_url: null, available_quantity: 10, entry_date: '2026-11-14', ...over,
});

const state = (data: OldestLotRow[] | null, over: Partial<HomeQueryResult<OldestLotRow[]>> = {}): HomeQueryResult<OldestLotRow[]> => ({
    data, error: null, isLoading: data === null, updatedAt: null, retry: vi.fn(), ...over,
});

const renderList = (s: HomeQueryResult<OldestLotRow[]>) => render(<MemoryRouter><SellFirstList state={s} now={NOW} /></MemoryRouter>);

describe('SellFirstList', () => {
    it('cada lote: nombre, "N cajas en stock" y chip de dias en bodega', () => {
        renderList(state([lot({ available_quantity: 120 })]));
        const row = screen.getByTestId('sell-first-row');
        expect(row).toHaveTextContent('Aguacate Hass');
        expect(row).toHaveTextContent('home.sellFirst.boxes|count=120');
        expect(within(row).getByTestId('days-chip')).toHaveTextContent('inventory.list.row.daysValue|count=30');
    });

    it('chip resaltado con 24 dias o mas (AGED_LOT_DAYS) y neutro por debajo', () => {
        renderList(state([
            lot({ id: 'a', name: 'Viejo', entry_date: '2026-11-20' }), // 24 dias
            lot({ id: 'b', name: 'Nuevo', entry_date: '2026-11-21' }), // 23 dias
        ]));
        const [old, fresh] = screen.getAllByTestId('days-chip');
        expect(old.className).toMatch(/status-alert/);
        expect(fresh.className).not.toMatch(/status-alert/);
    });

    it('entry_date NULL: sin chip', () => {
        renderList(state([lot({ entry_date: null })]));
        expect(screen.getByTestId('sell-first-row')).toBeInTheDocument();
        expect(screen.queryByTestId('days-chip')).not.toBeInTheDocument();
        expect(document.body.textContent).not.toMatch(/N\/D|daysNA/);
    });

    it('sin foto: placeholder', () => {
        renderList(state([lot({ image_url: null })]));
        expect(screen.getByTestId('product-image-placeholder')).toBeInTheDocument();
    });

    it('S2: la foto es decorativa (alt vacio, el nombre ya esta al lado)', () => {
        const { container } = renderList(state([lot({ image_url: 'https://cdn.test/aguacate.jpg' })]));
        const img = container.querySelector('img');
        expect(img).not.toBeNull();
        expect(img).toHaveAttribute('alt', '');
        expect(screen.getAllByText('Aguacate Hass')).toHaveLength(1);
    });

    it('W2: un refetch fallido con datos los conserva y muestra el aviso discreto (sin Reintentar de bloque)', () => {
        renderList(state([lot()], { error: new Error('x') }));
        expect(screen.getByTestId('sell-first-row')).toBeInTheDocument();
        expect(screen.getByText('home.error.stale')).toBeInTheDocument();
        expect(screen.queryByText('home.error.title')).not.toBeInTheDocument();
    });

    it('sin error no hay aviso de datos viejos', () => {
        renderList(state([lot()]));
        expect(screen.queryByText('home.error.stale')).not.toBeInTheDocument();
    });

    it('"Ver inventario completo" va a /inventario?orden=mas-dias', () => {
        renderList(state([lot()]));
        expect(screen.getByRole('link', { name: 'home.sellFirst.viewAll' })).toHaveAttribute('href', '/inventario?orden=mas-dias');
    });

    it('vacio: "Sin lotes en bodega"', () => {
        renderList(state([]));
        expect(screen.getByText('home.sellFirst.empty')).toBeInTheDocument();
        expect(screen.queryByTestId('sell-first-row')).not.toBeInTheDocument();
    });

    it('cargando: Skeleton; error: mensaje + Reintentar', () => {
        const { unmount } = renderList(state(null));
        expect(screen.getByTestId('home-skeleton')).toBeInTheDocument();
        unmount();
        const retry = vi.fn();
        renderList(state(null, { error: new Error('down'), isLoading: false, retry }));
        screen.getByRole('button', { name: 'home.error.retry' }).click();
        expect(retry).toHaveBeenCalled();
    });
});
