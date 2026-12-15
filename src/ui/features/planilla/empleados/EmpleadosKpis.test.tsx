import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';

vi.mock('react-i18next', async () => (await import('../../dispatch/dispatchTestUtils')).i18nMock());

import { EmpleadosKpis } from './EmpleadosKpis';
import type { EmpleadosResumen } from './empleadosResumen';
import type { AnticiposResumen } from './anticiposResumen';

const resumen = (o: Partial<EmpleadosResumen> = {}): EmpleadosResumen => ({
    enPlanilla: 12, fueraDePlanilla: 0, nuevosMes: 3, departamentosActivos: ['Bodega 4', 'Ventas'],
    chips: { todos: 12, porDepartamento: {}, sinDepartamento: 0 }, ...o,
});
const anticipos = (o: Partial<AnticiposResumen> = {}): AnticiposResumen => ({ saldoTotal: 160, empleados: 2, cuotaPorEmpleado: new Map(), ...o });

const kpi = (label: string) => within(screen.getByRole('group', { name: `empleados.lista.kpis.${label}` }));

function renderKpis(o: Partial<React.ComponentProps<typeof EmpleadosKpis>> = {}) {
    const onRetry = vi.fn();
    render(<EmpleadosKpis resumen={resumen()} anticipos={anticipos()} resumenError={false} anticiposError={false} isLoading={false} onRetry={onRetry} {...o} />);
    return { onRetry };
}

describe('EmpleadosKpis', () => {
    it('muestra los 4 KPIs con sus valores', () => {
        renderKpis();
        expect(kpi('en_planilla').getByText('12')).toBeInTheDocument();
        expect(kpi('por_departamento').getByText('2')).toBeInTheDocument();
        expect(kpi('anticipos_activos').getByText('$160.00')).toBeInTheDocument();
        expect(kpi('nuevos').getByText('3')).toBeInTheDocument();
    });

    it('hint de En planilla: "Todos activos" si nadie esta fuera; "N fuera de planilla" si hay', () => {
        renderKpis();
        expect(kpi('en_planilla').getByText('empleados.lista.kpis.todos_activos')).toBeInTheDocument();
    });

    it('hint de En planilla con inactivos/liquidados cuenta los de fuera', () => {
        renderKpis({ resumen: resumen({ fueraDePlanilla: 4 }) });
        expect(kpi('en_planilla').getByText('empleados.lista.kpis.fuera_de_planilla|count=4')).toBeInTheDocument();
    });

    it('hint de Por departamento: nombres separados por coma, hasta 5', () => {
        renderKpis({ resumen: resumen({ departamentosActivos: ['A', 'B', 'C', 'D', 'E'] }) });
        expect(kpi('por_departamento').getByText('A, B, C, D, E')).toBeInTheDocument();
    });

    it('con mas de 5 departamentos: 5 nombres y "y N mas"', () => {
        renderKpis({ resumen: resumen({ departamentosActivos: ['A', 'B', 'C', 'D', 'E', 'F', 'G'] }) });
        expect(kpi('por_departamento').getByText('A, B, C, D, E empleados.lista.kpis.y_mas|count=2')).toBeInTheDocument();
        expect(kpi('por_departamento').getByText('7')).toBeInTheDocument();
    });

    it('hint de Anticipos: cantidad de empleados distintos; Nuevos: "Ingresaron este mes"', () => {
        renderKpis();
        expect(kpi('anticipos_activos').getByText('empleados.lista.kpis.n_empleados|count=2')).toBeInTheDocument();
        expect(kpi('nuevos').getByText('empleados.lista.kpis.ingresaron_este_mes')).toBeInTheDocument();
    });

    it('si falla el resumen: los 3 KPIs de empleados muestran "—" (nunca 0), anticipos sigue y hay reintentar', () => {
        const { onRetry } = renderKpis({ resumen: null, resumenError: true });
        expect(kpi('en_planilla').getByText('—')).toBeInTheDocument();
        expect(kpi('por_departamento').getByText('—')).toBeInTheDocument();
        expect(kpi('nuevos').getByText('—')).toBeInTheDocument();
        expect(kpi('anticipos_activos').getByText('$160.00')).toBeInTheDocument();
        expect(screen.queryByText('0')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'common.retry' }));
        expect(onRetry).toHaveBeenCalledTimes(1);
    });

    it('si fallan los anticipos: solo ese KPI muestra "—" y el resto renderiza', () => {
        renderKpis({ anticipos: null, anticiposError: true });
        expect(kpi('anticipos_activos').getByText('—')).toBeInTheDocument();
        expect(kpi('en_planilla').getByText('12')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'common.retry' })).toBeInTheDocument();
    });

    it('mientras carga muestra "—" sin boton de reintentar', () => {
        renderKpis({ resumen: null, anticipos: null, isLoading: true });
        expect(kpi('en_planilla').getByText('—')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'common.retry' })).not.toBeInTheDocument();
    });

    it('sin errores no hay boton de reintentar', () => {
        renderKpis();
        expect(screen.queryByRole('button', { name: 'common.retry' })).not.toBeInTheDocument();
    });
});
