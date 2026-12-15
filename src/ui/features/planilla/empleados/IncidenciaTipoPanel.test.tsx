import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';

vi.mock('react-i18next', async () => (await import('../../dispatch/dispatchTestUtils')).i18nMock());

import { IncidenciaTipoPanel } from './IncidenciaTipoPanel';
import { INCIDENCIA_TIPOS } from './incidenciaTipos';

function setup(isOpen = true) {
    const onClose = vi.fn();
    const onAnticipo = vi.fn();
    const onNavigate = vi.fn();
    render(<IncidenciaTipoPanel isOpen={isOpen} empleadoNombre="Ana Perez" onClose={onClose} onAnticipo={onAnticipo} onNavigate={onNavigate} />);
    return { onClose, onAnticipo, onNavigate };
}

describe('IncidenciaTipoPanel (D8)', () => {
    it('lista los 9 tipos con la etiqueta del menu lateral y nombra al empleado en el titulo', () => {
        setup();
        const dialog = screen.getByRole('dialog');
        const botones = within(dialog).getAllByRole('button', { name: /^shell\.nav\./ });
        expect(botones).toHaveLength(9);
        expect(botones.map((b) => b.textContent)).toEqual(INCIDENCIA_TIPOS.map((t) => t.labelKey));
        expect(within(dialog).getByText(/empleados\.lista\.incidencia\.titulo\|nombre=Ana Perez/)).toBeInTheDocument();
    });

    it('cerrado no renderiza nada', () => {
        setup(false);
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('elegir Anticipo llama al callback del modal y no navega', () => {
        const { onAnticipo, onNavigate } = setup();
        fireEvent.click(screen.getByRole('button', { name: 'shell.nav.anticipos' }));
        expect(onAnticipo).toHaveBeenCalledTimes(1);
        expect(onNavigate).not.toHaveBeenCalled();
    });

    it('elegir Horas extra navega a su modulo y no abre el modal de anticipo', () => {
        const { onAnticipo, onNavigate } = setup();
        fireEvent.click(screen.getByRole('button', { name: 'shell.nav.horas-extras' }));
        expect(onNavigate).toHaveBeenCalledWith('/planilla/horas-extras');
        expect(onAnticipo).not.toHaveBeenCalled();
    });

    it('con anticipoDisabledReason el item Anticipos queda deshabilitado, muestra el motivo y no llama al callback', () => {
        const onAnticipo = vi.fn();
        render(
            <IncidenciaTipoPanel
                isOpen empleadoNombre="Ana Perez" onClose={vi.fn()} onAnticipo={onAnticipo} onNavigate={vi.fn()}
                anticipoDisabledReason="empleados.lista.menu.reason_no_activo"
            />
        );
        const boton = screen.getByRole('button', { name: /shell\.nav\.anticipos/ });
        expect(boton).toBeDisabled();
        expect(within(boton).getByText('empleados.lista.menu.reason_no_activo')).toBeInTheDocument();
        fireEvent.click(boton);
        expect(onAnticipo).not.toHaveBeenCalled();
    });

    it('con anticipoDisabledReason los otros 8 tipos siguen habilitados', () => {
        render(
            <IncidenciaTipoPanel
                isOpen empleadoNombre="Ana Perez" onClose={vi.fn()} onAnticipo={vi.fn()} onNavigate={vi.fn()}
                anticipoDisabledReason="x"
            />
        );
        const dialog = screen.getByRole('dialog');
        const deshabilitados = within(dialog).getAllByRole('button', { name: /shell\.nav\./ }).filter((b) => (b as HTMLButtonElement).disabled);
        expect(deshabilitados).toHaveLength(1);
    });

    it('otro tipo (Permisos) navega a su propia ruta', () => {
        const { onNavigate } = setup();
        fireEvent.click(screen.getByRole('button', { name: 'shell.nav.permisos-empleados' }));
        expect(onNavigate).toHaveBeenCalledWith('/planilla/permisos-empleados');
    });
});
