import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react';

vi.mock('react-i18next', async () => (await import('../../dispatch/dispatchTestUtils')).i18nMock());

import { EmpleadoRow, EmpleadoCard } from './EmpleadoRowParts';
import type { Empleado } from '../../../../services/planillaEmpleadosService';
import type { MenuItem } from '../../../components/RowActionsMenu';

const makeEmpleado = (o: Partial<Empleado> = {}): Empleado => ({
    id: 'e1', tenant_id: 't1', codigo: 'EMP-2026-001', codigo_empleado_manual: 'M-77', nombre_completo: 'Ana Perez',
    cargo: 'Bodeguera', departamento: 'Bodega 4', fecha_ingreso: '2026-03-15', sueldo_mensual: 1500, estado: 'activo',
    foto_url: null, deleted_at: null, created_at: '2026-01-01T00:00:00Z',
    ...o,
} as Empleado);

const items: MenuItem[] = [{ id: 'perfil', label: 'Ver perfil' }, { id: 'baja', label: 'Dar de baja', tone: 'destructive', separatorBefore: true }];

function renderRow(o: { empleado?: Partial<Empleado>; colorKey?: 'blue'; cuotaAnticipo?: number } = {}) {
    const onOpen = vi.fn();
    const onMenuSelect = vi.fn();
    render(
        <table><tbody>
            <EmpleadoRow empleado={makeEmpleado(o.empleado)} colorKey={o.colorKey} cuotaAnticipo={o.cuotaAnticipo} menuItems={items} onMenuSelect={onMenuSelect} onOpen={onOpen} />
        </tbody></table>
    );
    return { onOpen, onMenuSelect };
}

describe('EmpleadoRow (desktop)', () => {
    it('muestra avatar con iniciales, nombre, cargo, departamento, ingreso, sueldo y estado', () => {
        renderRow();
        expect(screen.getByText('AP')).toBeInTheDocument();
        expect(screen.getByText('Ana Perez')).toBeInTheDocument();
        expect(screen.getByText('Bodeguera')).toBeInTheDocument();
        expect(screen.getByText('Bodega 4')).toBeInTheDocument();
        expect(screen.getByText(/15.*2026/)).toBeInTheDocument();
        expect(screen.getByText('$1,500.00')).toBeInTheDocument();
        expect(screen.getByText('empleados.filter_active')).toBeInTheDocument();
    });

    it('no muestra el codigo del empleado (ni el automatico ni el manual)', () => {
        renderRow();
        expect(screen.queryByText(/EMP-2026-001/)).not.toBeInTheDocument();
        expect(screen.queryByText(/M-77/)).not.toBeInTheDocument();
    });

    it('sin cargo, departamento, sueldo (null) muestra guion en cada celda', () => {
        renderRow({ empleado: { cargo: null, departamento: null, sueldo_mensual: null } });
        const celdas = screen.getAllByRole('cell');
        // cargo, departamento y sueldo
        expect(within(celdas[1]).getByText('—')).toBeInTheDocument();
        expect(within(celdas[2]).getByText('—')).toBeInTheDocument();
        expect(within(celdas[4]).getByText('—')).toBeInTheDocument();
    });

    it('el pill de departamento cambia de aspecto segun el color del catalogo (y uno desconocido es neutro)', () => {
        renderRow({ colorKey: 'blue' });
        const conColor = screen.getByText('Bodega 4').className;
        cleanup();
        renderRow({});
        const sinColor = screen.getByText('Bodega 4').className;
        expect(conColor).not.toBe(sinColor);
    });

    it('con anticipo activo muestra "Anticipo activo · cuota de $X" con la cuota formateada', () => {
        renderRow({ cuotaAnticipo: 50 });
        expect(screen.getByText('empleados.lista.fila.anticipo_activo|monto=$50.00')).toBeInTheDocument();
    });

    it('sin anticipo (undefined o 0) no muestra la linea', () => {
        renderRow({ cuotaAnticipo: 0 });
        expect(screen.queryByText(/anticipo_activo/)).not.toBeInTheDocument();
    });

    it('click en la fila abre el perfil', () => {
        const { onOpen } = renderRow();
        fireEvent.click(screen.getByText('Ana Perez'));
        expect(onOpen).toHaveBeenCalledTimes(1);
    });

    it('el menu "..." selecciona una accion SIN abrir el perfil', () => {
        const { onOpen, onMenuSelect } = renderRow();
        fireEvent.click(screen.getByRole('button', { name: 'empleados.lista.menu.trigger|nombre=Ana Perez' }));
        fireEvent.click(screen.getByRole('menuitem', { name: 'Dar de baja' }));
        expect(onMenuSelect).toHaveBeenCalledWith('baja');
        expect(onOpen).not.toHaveBeenCalled();
    });

    it('abrir el menu tampoco navega al perfil', () => {
        const { onOpen } = renderRow();
        fireEvent.click(screen.getByRole('button', { name: 'empleados.lista.menu.trigger|nombre=Ana Perez' }));
        expect(onOpen).not.toHaveBeenCalled();
    });
});

describe('EmpleadoCard (movil)', () => {
    function renderCard(o: { empleado?: Partial<Empleado>; cuotaAnticipo?: number } = {}) {
        const onOpen = vi.fn();
        const onMenuSelect = vi.fn();
        render(<EmpleadoCard empleado={makeEmpleado(o.empleado)} cuotaAnticipo={o.cuotaAnticipo} menuItems={items} onMenuSelect={onMenuSelect} onOpen={onOpen} />);
        return { onOpen, onMenuSelect };
    }

    it('muestra los mismos datos, sin codigo, y la linea de anticipo', () => {
        renderCard({ cuotaAnticipo: 25.5 });
        expect(screen.getByText('Ana Perez')).toBeInTheDocument();
        expect(screen.getByText('Bodeguera')).toBeInTheDocument();
        expect(screen.getByText('Bodega 4')).toBeInTheDocument();
        expect(screen.getByText('$1,500.00')).toBeInTheDocument();
        expect(screen.getByText('empleados.lista.fila.anticipo_activo|monto=$25.50')).toBeInTheDocument();
        expect(screen.queryByText(/EMP-2026-001/)).not.toBeInTheDocument();
    });

    it('sin cargo ni sueldo usa guion', () => {
        renderCard({ empleado: { cargo: null, sueldo_mensual: null, departamento: '' } });
        expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(3);
    });

    it('tocar la tarjeta abre el perfil; el menu en hoja (sheet) no', () => {
        const { onOpen, onMenuSelect } = renderCard();
        fireEvent.click(screen.getByText('Ana Perez'));
        expect(onOpen).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByRole('button', { name: 'empleados.lista.menu.trigger|nombre=Ana Perez' }));
        expect(screen.getByRole('menu')).toHaveAttribute('data-presentation', 'sheet');
        fireEvent.click(screen.getByRole('menuitem', { name: 'Ver perfil' }));
        expect(onMenuSelect).toHaveBeenCalledWith('perfil');
        expect(onOpen).toHaveBeenCalledTimes(1);
    });
});
