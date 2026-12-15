import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('react-i18next', async () => (await import('../../dispatch/dispatchTestUtils')).i18nMock());

const showToast = vi.fn();
vi.mock('../../../../context/ToastContext', () => ({ useToast: () => ({ showToast }) }));
vi.mock('../../../../utils/logger', () => ({ Logger: { error: vi.fn() } }));
vi.mock('../hooks/useCompromisosActivos', () => ({ useCompromisosActivos: vi.fn() }));
vi.mock('../../../../services/planillaEmpleadosService', () => ({
    planillaEmpleadosService: { updateEmpleado: vi.fn() },
}));

import { DarDeBajaModal } from './DarDeBajaModal';
import { useCompromisosActivos } from '../hooks/useCompromisosActivos';
import { planillaEmpleadosService } from '../../../../services/planillaEmpleadosService';

const updateEmpleado = vi.mocked(planillaEmpleadosService.updateEmpleado);
const compromisos = vi.mocked(useCompromisosActivos);

const empleado = { id: 'e1', nombre_completo: 'Ana Perez' };

const sinCompromisos = { anticipos: [], descuentos: [], horasExtras: [], tieneCompromisos: false, descripcion: '' };
const conAnticipo = { ...sinCompromisos, tieneCompromisos: true, descripcion: 'Anticipo V-001: $60.00 pendiente — aviso' };

function setup() {
    const onClose = vi.fn();
    const onDone = vi.fn();
    render(<DarDeBajaModal empleado={empleado} onClose={onClose} onDone={onDone} />);
    return { onClose, onDone };
}

beforeEach(() => {
    vi.clearAllMocks();
    compromisos.mockReturnValue(sinCompromisos);
    updateEmpleado.mockResolvedValue({} as never);
});

describe('DarDeBajaModal (PEL Dar de baja)', () => {
    it('consulta los compromisos del empleado y por defecto esta elegido Inactivar', () => {
        setup();
        expect(compromisos).toHaveBeenCalledWith('e1', true);
        expect(screen.getByRole('radio', { name: 'empleados.lista.baja.inactivar' })).toBeChecked();
        expect(screen.getByRole('radio', { name: 'empleados.lista.baja.liquidar' })).not.toBeChecked();
    });

    it('sin compromisos no muestra la advertencia', () => {
        setup();
        expect(screen.queryByText(/Anticipo V-001/)).not.toBeInTheDocument();
    });

    it('con compromisos muestra la advertencia con su descripcion', () => {
        compromisos.mockReturnValue(conAnticipo);
        setup();
        expect(screen.getByText('empleados.warning_compromisos_activos_title')).toBeInTheDocument();
        expect(screen.getByText('Anticipo V-001: $60.00 pendiente — aviso')).toBeInTheDocument();
    });

    it('confirmar con la opcion por defecto inactiva, avisa y notifica al padre', async () => {
        const { onDone } = setup();
        fireEvent.click(screen.getByRole('button', { name: 'empleados.lista.baja.confirmar' }));

        await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
        expect(updateEmpleado).toHaveBeenCalledWith('e1', { estado: 'inactivo' });
        expect(showToast).toHaveBeenCalledWith('empleados.toast_estado_actualizado', 'success');
    });

    it('elegir Liquidar y confirmar liquida', async () => {
        const { onDone } = setup();
        fireEvent.click(screen.getByRole('radio', { name: 'empleados.lista.baja.liquidar' }));
        fireEvent.click(screen.getByRole('button', { name: 'empleados.lista.baja.confirmar' }));

        await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
        expect(updateEmpleado).toHaveBeenCalledWith('e1', { estado: 'liquidado' });
    });

    it('si falla: toast con el error, no avisa al padre y el modal sigue abierto', async () => {
        updateEmpleado.mockRejectedValue(new Error('rls denied'));
        const { onDone, onClose } = setup();
        fireEvent.click(screen.getByRole('button', { name: 'empleados.lista.baja.confirmar' }));

        await waitFor(() => expect(showToast).toHaveBeenCalledWith('rls denied', 'error'));
        expect(onDone).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: 'empleados.lista.baja.confirmar' })).toBeInTheDocument();
    });

    it('cancelar cierra sin tocar el empleado', () => {
        const { onClose } = setup();
        fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }));
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(updateEmpleado).not.toHaveBeenCalled();
    });
});
