import React from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight } from 'lucide-react';
import { SidePanel } from '../../../components/SidePanel';
import { INCIDENCIA_TIPOS, INCIDENCIA_ANTICIPO_ID } from './incidenciaTipos';

interface Props {
    isOpen: boolean;
    empleadoNombre: string;
    onClose: () => void;
    /** "Anticipo" abre el modal con el empleado preseleccionado. */
    onAnticipo: () => void;
    /** Los demas tipos navegan a su modulo. */
    onNavigate: (path: string) => void;
    /** Si viene, "Anticipos" se deshabilita mostrando el motivo (misma regla que el menu: solo empleados activos). */
    anticipoDisabledReason?: string;
}

/** Selector de tipo de incidencia (R7a, D8): panel lateral con los 9 tipos del menu lateral. */
export const IncidenciaTipoPanel: React.FC<Props> = ({ isOpen, empleadoNombre, onClose, onAnticipo, onNavigate, anticipoDisabledReason }) => {
    const { t } = useTranslation();
    // t tipado por claves literales: las claves vienen de datos (incidenciaTipos), como en navSections.
    const tt = t as unknown as (key: string, opts?: Record<string, unknown>) => string;

    return (
        <SidePanel
            isOpen={isOpen}
            onClose={onClose}
            closeLabel={tt('empleados.lista.incidencia.cerrar')}
            title={tt('empleados.lista.incidencia.titulo', { nombre: empleadoNombre })}
        >
            <p className="mb-3 text-sm text-text-secondary">{tt('empleados.lista.incidencia.descripcion')}</p>
            <ul className="flex flex-col gap-1">
                {INCIDENCIA_TIPOS.map((tipo) => {
                    const razon = tipo.id === INCIDENCIA_ANTICIPO_ID ? anticipoDisabledReason : undefined;
                    return (
                        <li key={tipo.id}>
                            <button
                                type="button"
                                disabled={Boolean(razon)}
                                title={razon}
                                onClick={() => (tipo.id === INCIDENCIA_ANTICIPO_ID ? onAnticipo() : onNavigate(tipo.path))}
                                className="flex w-full items-center justify-between rounded-md border border-border bg-surface-paper px-3 py-3 text-left text-sm font-semibold text-heading transition-colors hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-surface-paper"
                            >
                                <span className="flex flex-col">
                                    <span>{tt(tipo.labelKey)}</span>
                                    {razon && <span className="text-xs font-normal text-text-secondary">{razon}</span>}
                                </span>
                                <ChevronRight size={16} className="text-text-tertiary" aria-hidden="true" />
                            </button>
                        </li>
                    );
                })}
            </ul>
        </SidePanel>
    );
};
