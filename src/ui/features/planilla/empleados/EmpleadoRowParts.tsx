import React from 'react';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../../../components/Avatar';
import { Badge, type BadgeVariant } from '../../../components/Badge';
import { RowActionsMenu, type MenuItem } from '../../../components/RowActionsMenu';
import { getColorClasses } from '../../../../utils/departamentoColorUtils';
import { fmtSueldo } from '../../../../utils/sueldoUtils';
import type { ColorKey } from '../../../../services/departamentosService';
import type { Empleado } from '../../../../services/planillaEmpleadosService';

export interface EmpleadoFilaProps {
    empleado: Empleado;
    /** `color_key` del departamento en el catalogo; sin el (departamento ajeno al catalogo) el pill es neutro. */
    colorKey?: ColorKey;
    /** Suma de cuotas de los anticipos activos; `undefined`/0 = sin linea. */
    cuotaAnticipo?: number;
    menuItems: MenuItem[];
    onMenuSelect: (id: string) => void;
    onOpen: () => void;
}

const EM_DASH = '—';

const ESTADO_BADGE: Record<Empleado['estado'], { variant: BadgeVariant; labelKey: string }> = {
    activo: { variant: 'ok', labelKey: 'empleados.filter_active' },
    inactivo: { variant: 'neutral', labelKey: 'empleados.filter_inactive' },
    liquidado: { variant: 'alert', labelKey: 'empleados.filter_liquidado' },
};

function fmtFecha(iso: string | null): string {
    if (!iso) return EM_DASH;
    return new Date(`${iso}T00:00:00`).toLocaleDateString('es-SV', { day: '2-digit', month: 'short', year: 'numeric' });
}

// El t tipado de i18next exige claves literales; aqui vienen de tablas de datos, como en navSections.
type LooseT = (key: string, opts?: Record<string, unknown>) => string;
const useLooseT = (): LooseT => useTranslation().t as unknown as LooseT;

const DepartamentoPill: React.FC<{ departamento: string | null; colorKey?: ColorKey }> = ({ departamento, colorKey }) => {
    if (!departamento) return <span className="text-sm text-text-tertiary">{EM_DASH}</span>;
    return (
        <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold ${getColorClasses(colorKey)}`}>
            {departamento}
        </span>
    );
};

const EstadoPill: React.FC<{ estado: Empleado['estado'] }> = ({ estado }) => {
    const t = useLooseT();
    const { variant, labelKey } = ESTADO_BADGE[estado];
    return <Badge variant={variant} label={t(labelKey)} dot />;
};

const AnticipoLinea: React.FC<{ cuota?: number }> = ({ cuota }) => {
    const t = useLooseT();
    if (!cuota) return null;
    return <p className="text-xs font-semibold text-error">{t('empleados.lista.fila.anticipo_activo', { monto: fmtSueldo(cuota) })}</p>;
};

/** Contiene el menu: frena el click (y el burbujeo de React desde el portal) para no abrir el perfil de la fila. */
const MenuCell: React.FC<{ nombre: string; items: MenuItem[]; onSelect: (id: string) => void; presentation: 'popover' | 'sheet' }> = ({ nombre, items, onSelect, presentation }) => {
    const t = useLooseT();
    return (
        <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <RowActionsMenu items={items} onSelect={onSelect} presentation={presentation} triggerLabel={t('empleados.lista.menu.trigger', { nombre })} />
        </div>
    );
};

/** Fila de la tabla (desktop). */
export const EmpleadoRow: React.FC<EmpleadoFilaProps> = ({ empleado, colorKey, cuotaAnticipo, menuItems, onMenuSelect, onOpen }) => (
    <tr
        onClick={onOpen}
        onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(); }}
        tabIndex={0}
        className="cursor-pointer border-b border-border/50 transition-colors hover:bg-surface/60 focus:outline-none focus-visible:bg-surface/60"
    >
        <td className="p-3">
            <div className="flex items-center gap-3">
                <Avatar nombre={empleado.nombre_completo} fotoUrl={empleado.foto_url} size={36} />
                <div className="min-w-0">
                    <p className="truncate font-semibold text-heading">{empleado.nombre_completo}</p>
                    <AnticipoLinea cuota={cuotaAnticipo} />
                </div>
            </div>
        </td>
        <td className="p-3 text-sm text-text-secondary">{empleado.cargo || EM_DASH}</td>
        <td className="p-3"><DepartamentoPill departamento={empleado.departamento} colorKey={colorKey} /></td>
        <td className="p-3 text-sm text-text-secondary">{fmtFecha(empleado.fecha_ingreso)}</td>
        <td className="p-3 text-right font-semibold text-heading">{fmtSueldo(empleado.sueldo_mensual)}</td>
        <td className="p-3 text-center"><EstadoPill estado={empleado.estado} /></td>
        <td className="p-3 text-right">
            <MenuCell nombre={empleado.nombre_completo} items={menuItems} onSelect={onMenuSelect} presentation="popover" />
        </td>
    </tr>
);

/** Tarjeta (movil, menu como hoja inferior). */
export const EmpleadoCard: React.FC<EmpleadoFilaProps> = ({ empleado, colorKey, cuotaAnticipo, menuItems, onMenuSelect, onOpen }) => (
    <div className="flex items-start gap-3 rounded-lg border border-border bg-surface-paper p-3">
        <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-start gap-3 text-left">
            <Avatar nombre={empleado.nombre_completo} fotoUrl={empleado.foto_url} size={40} />
            <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-heading">{empleado.nombre_completo}</p>
                <p className="truncate text-xs text-text-secondary">{empleado.cargo || EM_DASH}</p>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <DepartamentoPill departamento={empleado.departamento} colorKey={colorKey} />
                    <EstadoPill estado={empleado.estado} />
                </div>
                <p className="mt-1 text-xs text-text-secondary">{fmtFecha(empleado.fecha_ingreso)} · <span className="font-semibold text-heading">{fmtSueldo(empleado.sueldo_mensual)}</span></p>
                <AnticipoLinea cuota={cuotaAnticipo} />
            </div>
        </button>
        <MenuCell nombre={empleado.nombre_completo} items={menuItems} onSelect={onMenuSelect} presentation="sheet" />
    </div>
);
