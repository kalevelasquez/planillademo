import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import { PlanillaLayout } from './PlanillaLayout';
import { useQuincenasStore } from '../../../store/quincenasStore';

vi.mock('../../../store/quincenasStore', () => ({ useQuincenasStore: vi.fn() }));

const mockedUseQuincenasStore = vi.mocked(useQuincenasStore);

const QUINCENA_LABEL = '1ra Quincena Diciembre 2026';

function renderEn(path: string) {
    return render(
        <MemoryRouter initialEntries={[path]}>
            <Routes>
                <Route path="/planilla" element={<PlanillaLayout />}>
                    <Route path="anticipos" element={<div>contenido anticipos</div>} />
                    <Route path="empleados" element={<div>contenido empleados</div>} />
                </Route>
            </Routes>
        </MemoryRouter>
    );
}

beforeEach(() => {
    const state = {
        quincenas: [{ id: 'q1', etiqueta_estandar: QUINCENA_LABEL, fecha_inicio: '2026-12-01', estado: 'en_proceso' }],
        fetchQuincenas: vi.fn(),
        quincenaSeleccionadaId: 'q1',
        setQuincenaSeleccionadaId: vi.fn(),
    };
    mockedUseQuincenasStore.mockImplementation(((selector: (s: typeof state) => unknown) => selector(state)) as never);
});

describe('PlanillaLayout (caracterizacion del header compartido)', () => {
    it('/planilla/anticipos renderiza titulo del modulo y selector de quincena', () => {
        renderEn('/planilla/anticipos');
        expect(screen.getByRole('heading', { level: 1, name: 'Anticipos' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: QUINCENA_LABEL })).toBeInTheDocument();
        expect(screen.getByText('contenido anticipos')).toBeInTheDocument();
    });

    it('/planilla/empleados es dueno de su header: el layout no pinta titulo ni selector de quincena, solo el contenido', () => {
        renderEn('/planilla/empleados');
        expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: QUINCENA_LABEL })).not.toBeInTheDocument();
        expect(screen.queryByText('PLANILLA')).not.toBeInTheDocument();
        expect(screen.getByText('contenido empleados')).toBeInTheDocument();
    });
});
