import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { i18nMock } from '../../dispatch/dispatchTestUtils';

vi.mock('react-i18next', () => i18nMock());

import { AttentionCards } from './AttentionCards';
import type { AttentionData, AttentionState } from './useAttention';

const data = (over: Partial<AttentionData> = {}): AttentionData => ({
    pending: { count: 1, ageDays: 7, source: 'store' },
    approved: 9,
    lowStock: { count: 2, names: ['Aguacate', 'Mango'] },
    ...over,
});

const ready = (d: AttentionData, over: Partial<AttentionState> = {}): AttentionState => ({ data: d, isLoading: false, error: null, failed: [], retry: vi.fn(), updatedAt: null, ...over });

const renderCards = (state: AttentionState) => render(<MemoryRouter><AttentionCards state={state} /></MemoryRouter>);

describe('AttentionCards', () => {
    it('Por aprobar: cuenta, edad del mas antiguo y enlace a la pestana por-aprobar', () => {
        renderCards(ready(data()));
        const card = screen.getByRole('link', { name: /home\.attention\.pending\.label/ });
        expect(card).toHaveAttribute('href', '/pedidos?tab=por-aprobar');
        expect(card).toHaveTextContent('1');
        expect(card).toHaveTextContent('home.attention.pendingStoreAge|count=7');
    });

    it('edad 0 -> "hoy"; no tienda -> texto sin "de la tienda"', () => {
        renderCards(ready(data({ pending: { count: 2, ageDays: 0, source: 'store' } })));
        expect(screen.getByText('home.attention.pendingStoreToday')).toBeInTheDocument();
    });

    it('pedido interno: variante sin tienda (con edad y hoy)', () => {
        const { unmount } = renderCards(ready(data({ pending: { count: 1, ageDays: 3, source: 'internal' } })));
        expect(screen.getByText('home.attention.pendingAge|count=3')).toBeInTheDocument();
        unmount();
        renderCards(ready(data({ pending: { count: 1, ageDays: 0, source: 'internal' } })));
        expect(screen.getByText('home.attention.pendingToday')).toBeInTheDocument();
    });

    it('W3: pedido de WhatsApp -> texto de WhatsApp (con edad y hoy), nunca "de la tienda"', () => {
        const { unmount } = renderCards(ready(data({ pending: { count: 1, ageDays: 3, source: 'whatsapp' } })));
        expect(screen.getByText('home.attention.pendingWhatsappAge|count=3')).toBeInTheDocument();
        expect(screen.queryByText(/pendingStore/)).not.toBeInTheDocument();
        unmount();
        renderCards(ready(data({ pending: { count: 1, ageDays: 0, source: 'whatsapp' } })));
        expect(screen.getByText('home.attention.pendingWhatsappToday')).toBeInTheDocument();
    });

    it('Por preparar: cuenta de Aprobados y enlace a Despacho', () => {
        renderCards(ready(data()));
        const card = screen.getByRole('link', { name: /home\.attention\.approved\.label/ });
        expect(card).toHaveAttribute('href', '/despacho');
        expect(card).toHaveTextContent('9');
        expect(card).toHaveTextContent('home.attention.approved.subtitle');
    });

    it('Stock bajo: cuenta y los 2 nombres unidos ("A y B"), enlace a /inventario', () => {
        renderCards(ready(data()));
        const card = screen.getByRole('link', { name: /home\.attention\.lowStock\.label/ });
        expect(card).toHaveAttribute('href', '/inventario');
        expect(card).toHaveTextContent('Aguacate y Mango');
    });

    it('Stock bajo con un solo lote muestra un nombre', () => {
        renderCards(ready(data({ lowStock: { count: 1, names: ['Mango'] } })));
        const card = screen.getByRole('link', { name: /home\.attention\.lowStock\.label/ });
        expect(card).toHaveTextContent('Mango');
        expect(card).not.toHaveTextContent(' y ');
    });

    it('una tarjeta con conteo 0 se oculta y NO aparece "Todo al dia" si hay otra', () => {
        renderCards(ready(data({ pending: { count: 0, ageDays: null, source: 'internal' }, approved: 3, lowStock: { count: 0, names: [] } })));
        expect(screen.getAllByRole('link')).toHaveLength(1);
        expect(screen.getByRole('link', { name: /home\.attention\.approved\.label/ })).toBeInTheDocument();
        expect(screen.queryByText('home.attention.allClear.title')).not.toBeInTheDocument();
    });

    it('todo en 0 -> un solo estado "Todo al dia" sin tarjetas', () => {
        renderCards(ready(data({ pending: { count: 0, ageDays: null, source: 'internal' }, approved: 0, lowStock: { count: 0, names: [] } })));
        expect(screen.getByText('home.attention.allClear.title')).toBeInTheDocument();
        expect(screen.queryAllByRole('link')).toHaveLength(0);
    });

    it('tarjetas sin permiso (null) no se renderizan; si las permitidas estan en 0 -> "Todo al dia"', () => {
        renderCards(ready({ pending: null, approved: 0, lowStock: null }));
        expect(screen.getByText('home.attention.allClear.title')).toBeInTheDocument();
    });

    it('cargando: skeleton y sin tarjetas', () => {
        renderCards({ data: null, isLoading: true, error: null, failed: [], retry: vi.fn(), updatedAt: null });
        expect(screen.getByTestId('home-skeleton')).toBeInTheDocument();
        expect(screen.queryAllByRole('link')).toHaveLength(0);
    });

    it('error: mensaje inline con reintentar que llama a retry', () => {
        const retry = vi.fn();
        renderCards({ data: null, isLoading: false, error: new Error('x'), failed: ['pending', 'approved', 'lowStock'], retry, updatedAt: null });
        expect(screen.getByText('home.error.title')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'home.error.retry' }));
        expect(retry).toHaveBeenCalledTimes(1);
    });

    it('W1: una fuente fallida (con otras cargadas) muestra su error compacto con Reintentar de ESA fuente, y las tarjetas cargadas siguen', () => {
        const retry = vi.fn();
        renderCards(ready(data({ pending: null }), { failed: ['pending'], retry }));
        expect(screen.getByRole('link', { name: /home\.attention\.approved\.label/ })).toBeInTheDocument();
        expect(screen.getByText('home.attention.sourceError|label=home.attention.pending.label')).toBeInTheDocument();
        expect(screen.queryByText('home.error.title')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'home.error.retry' }));
        expect(retry).toHaveBeenCalledWith('pending');
    });

    it('W1: una fuente fallida y las demas en 0 -> NO "Todo al dia", solo el error de esa fuente', () => {
        renderCards(ready({ pending: null, approved: 0, lowStock: { count: 0, names: [] } }, { failed: ['pending'] }));
        expect(screen.queryByText('home.attention.allClear.title')).not.toBeInTheDocument();
        expect(screen.getByText('home.attention.sourceError|label=home.attention.pending.label')).toBeInTheDocument();
    });

    it('W1: dos fuentes fallidas -> un aviso por cada una', () => {
        renderCards(ready(data({ pending: null, approved: null }), { failed: ['pending', 'approved'] }));
        expect(screen.getByText('home.attention.sourceError|label=home.attention.pending.label')).toBeInTheDocument();
        expect(screen.getByText('home.attention.sourceError|label=home.attention.approved.label')).toBeInTheDocument();
        expect(screen.getAllByRole('button', { name: 'home.error.retry' })).toHaveLength(2);
    });
});
