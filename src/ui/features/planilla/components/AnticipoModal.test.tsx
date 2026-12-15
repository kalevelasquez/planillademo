import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import { AnticipoModal } from './AnticipoModal';
import { ToastProvider } from '../../../../context/ToastContext';

vi.mock('../../../../store/authStore', () => ({
    useAuthStore: () => ({ profile: { id: 'u1', tenant_id: 't1', role: 'admin' } }),
}));

const empleados = [
    { id: 'e1', nombre_completo: 'Ana Perez', cargo: 'Bodeguera', codigo: 'EMP-001', codigo_empleado_manual: null },
    { id: 'e2', nombre_completo: 'Luis Gomez', cargo: null, codigo: 'EMP-002', codigo_empleado_manual: null },
];

const PLACEHOLDER = 'Buscar por nombre o código de empleado...';

function renderModal(empleadoInicial?: (typeof empleados)[number]) {
    return render(
        <ToastProvider>
            <AnticipoModal empleados={empleadoInicial ? [empleadoInicial] : empleados} empleadoInicial={empleadoInicial} onClose={vi.fn()} onSaved={vi.fn()} />
        </ToastProvider>
    );
}

describe('AnticipoModal con empleadoInicial (R7a, D9)', () => {
    it('abre con ese empleado seleccionado y el formulario visible, sin el panel de captura IA', () => {
        renderModal(empleados[0]);
        expect(screen.getByText('Ana Perez — Bodeguera')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Ingresar manualmente' })).not.toBeInTheDocument();
        expect(screen.queryByPlaceholderText(PLACEHOLDER)).not.toBeInTheDocument();
    });

    it('con otro empleado inicial preselecciona al otro (no es un valor fijo)', () => {
        renderModal(empleados[1]);
        expect(screen.getByText('Luis Gomez')).toBeInTheDocument();
        expect(screen.queryByText('Ana Perez — Bodeguera')).not.toBeInTheDocument();
    });

    it('el empleado preseleccionado se puede quitar y vuelve el buscador', () => {
        renderModal(empleados[0]);
        fireEvent.click(screen.getByText('Ana Perez — Bodeguera').nextElementSibling as HTMLElement);
        expect(screen.getByPlaceholderText(PLACEHOLDER)).toBeInTheDocument();
    });
});

describe('AnticipoModal sin empleadoInicial (caracterizacion)', () => {
    it('al ingresar manualmente no hay ningun empleado preseleccionado: se muestra el buscador vacio', () => {
        renderModal();
        fireEvent.click(screen.getByRole('button', { name: 'Ingresar manualmente' }));
        expect(screen.getByPlaceholderText(PLACEHOLDER)).toHaveValue('');
        expect(screen.queryByText('Ana Perez — Bodeguera')).not.toBeInTheDocument();
        expect(screen.queryByText('Luis Gomez')).not.toBeInTheDocument();
    });

    it('elegir un empleado de la lista lo deja seleccionado (prueba que el buscador sustituye al chip solo tras elegir)', () => {
        renderModal();
        fireEvent.click(screen.getByRole('button', { name: 'Ingresar manualmente' }));
        fireEvent.focus(screen.getByPlaceholderText(PLACEHOLDER));
        fireEvent.click(screen.getByRole('button', { name: /Ana Perez — Bodeguera/ }));
        expect(screen.getByText('Ana Perez — Bodeguera')).toBeInTheDocument();
        expect(screen.queryByPlaceholderText(PLACEHOLDER)).not.toBeInTheDocument();
    });
});
