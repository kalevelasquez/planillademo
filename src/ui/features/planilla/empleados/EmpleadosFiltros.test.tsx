import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';

vi.mock('react-i18next', async () => (await import('../../dispatch/dispatchTestUtils')).i18nMock());

import { EmpleadosFiltros } from './EmpleadosFiltros';
import { SIN_DEPARTAMENTO } from '../../../../utils/departamentoFiltro';

const CATALOGO = ['Bodega 4', 'Ventas', 'Administración'];
const CHIPS = { todos: 10, porDepartamento: { 'Bodega 4': 6, Ventas: 3, 'Administración': 0 }, sinDepartamento: 1 };

function setup(o: Partial<React.ComponentProps<typeof EmpleadosFiltros>> = {}) {
    const handlers = { onSearchChange: vi.fn(), onEstadoChange: vi.fn(), onDepartamentoChange: vi.fn() };
    render(
        <EmpleadosFiltros
            search="" estado="activo" departamento="todos" catalogo={CATALOGO} chips={CHIPS}
            {...handlers} {...o}
        />
    );
    return handlers;
}

const chipsGroup = () => within(screen.getByRole('group', { name: 'empleados.lista.filtros.departamento' }));

describe('EmpleadosFiltros — chips de departamento', () => {
    it('Todos + cada departamento del catalogo con conteo > 0 + Sin departamento; omite los de conteo 0', () => {
        setup();
        const labels = chipsGroup().getAllByRole('button').map((b) => b.textContent);
        expect(labels).toEqual([
            'empleados.lista.filtros.todos10',
            'Bodega 46',
            'Ventas3',
            'empleados.lista.filtros.sin_departamento1',
        ]);
    });

    it('sin Sin departamento cuando su conteo es 0', () => {
        setup({ chips: { ...CHIPS, sinDepartamento: 0 } });
        expect(chipsGroup().queryByRole('button', { name: /sin_departamento/ })).not.toBeInTheDocument();
    });

    it('el chip seleccionado marca aria-pressed; otro chip dispara el cambio con su valor', () => {
        const { onDepartamentoChange } = setup({ departamento: 'Ventas' });
        expect(chipsGroup().getByRole('button', { name: /Ventas/ })).toHaveAttribute('aria-pressed', 'true');
        fireEvent.click(chipsGroup().getByRole('button', { name: /Bodega 4/ }));
        expect(onDepartamentoChange).toHaveBeenCalledWith('Bodega 4');
    });

    it('Sin departamento envia el valor interno SIN_DEPARTAMENTO', () => {
        const { onDepartamentoChange } = setup();
        fireEvent.click(chipsGroup().getByRole('button', { name: /sin_departamento/ }));
        expect(onDepartamentoChange).toHaveBeenCalledWith(SIN_DEPARTAMENTO);
    });

    it('un chip seleccionado cuyo conteo bajo a 0 sigue visible (no se pierde la seleccion)', () => {
        setup({ departamento: 'Administración' });
        expect(chipsGroup().getByRole('button', { name: /Administración/ })).toHaveAttribute('aria-pressed', 'true');
    });

    it('sin datos de chips (cargando o error): solo "Todos" con guion como conteo', () => {
        setup({ chips: null });
        const botones = chipsGroup().getAllByRole('button');
        expect(botones).toHaveLength(1);
        expect(botones[0].textContent).toBe('empleados.lista.filtros.todos—');
    });

    it('los chips viven dentro de un contenedor con scroll horizontal', () => {
        setup();
        const scroll = screen.getByTestId('empleados-chips-scroll');
        expect(within(scroll).getByRole('group', { name: 'empleados.lista.filtros.departamento' })).toBeInTheDocument();
    });
});

describe('EmpleadosFiltros — Estado y busqueda', () => {
    it('el select de Estado ofrece Activos, Inactivos, Liquidados, Todos y refleja el valor actual', () => {
        setup({ estado: 'activo' });
        const select = screen.getByRole('combobox', { name: 'empleados.lista.filtros.estado' });
        expect(select).toHaveValue('activo');
        const opciones = within(select).getAllByRole('option').map((o) => [o.getAttribute('value'), o.textContent]);
        expect(opciones).toEqual([
            ['activo', 'empleados.lista.filtros.estado_activos'],
            ['inactivo', 'empleados.lista.filtros.estado_inactivos'],
            ['liquidado', 'empleados.lista.filtros.estado_liquidados'],
            ['todos', 'empleados.lista.filtros.estado_todos'],
        ]);
    });

    it('cambiar el Estado notifica el nuevo valor', () => {
        const { onEstadoChange } = setup();
        fireEvent.change(screen.getByRole('combobox', { name: 'empleados.lista.filtros.estado' }), { target: { value: 'todos' } });
        expect(onEstadoChange).toHaveBeenCalledWith('todos');
    });

    it('la busqueda muestra el valor y notifica lo que se escribe', () => {
        const { onSearchChange } = setup({ search: 'ana' });
        const input = screen.getByPlaceholderText('empleados.lista.filtros.buscar');
        expect(input).toHaveValue('ana');
        fireEvent.change(input, { target: { value: 'ana l' } });
        expect(onSearchChange).toHaveBeenCalledWith('ana l');
    });
});
