import React, { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UserX } from 'lucide-react';
import { ConfirmModal } from '../../../components/ConfirmModal';
import { Banner } from '../../../components/Banner';
import { useToast } from '../../../../context/ToastContext';
import { planillaEmpleadosService, type Empleado } from '../../../../services/planillaEmpleadosService';
import { Logger } from '../../../../utils/logger';
import { useCompromisosActivos } from '../hooks/useCompromisosActivos';

type NuevoEstado = 'inactivo' | 'liquidado';

interface Props {
    empleado: Pick<Empleado, 'id' | 'nombre_completo'>;
    onClose: () => void;
    /** Se llama tras guardar con exito (el padre refresca lista, chips y KPIs y cierra el modal). */
    onDone: () => void;
}

/**
 * "Dar de baja" desde la lista (R7a, D11): Inactivar (por defecto) o Liquidar, con el aviso de
 * compromisos activos (D10). Usa la misma actualizacion de estado que el perfil; si falla, avisa y
 * deja el modal abierto.
 */
export const DarDeBajaModal: React.FC<Props> = ({ empleado, onClose, onDone }) => {
    const { t } = useTranslation();
    const { showToast } = useToast();
    const groupName = useId();
    const [estado, setEstado] = useState<NuevoEstado>('inactivo');
    const [isSaving, setIsSaving] = useState(false);
    const { tieneCompromisos, descripcion } = useCompromisosActivos(empleado.id, true);

    const handleConfirm = async () => {
        setIsSaving(true);
        try {
            await planillaEmpleadosService.updateEmpleado(empleado.id, { estado });
            showToast(t('empleados.toast_estado_actualizado'), 'success');
            onDone();
        } catch (err: unknown) {
            Logger.error('Error al dar de baja al empleado', { empleadoId: empleado.id, estado }, err);
            showToast(err instanceof Error ? err.message : t('empleados.error_cambiar_estado'), 'error');
        } finally {
            setIsSaving(false);
        }
    };

    const opciones: { value: NuevoEstado; label: string }[] = [
        { value: 'inactivo', label: t('empleados.lista.baja.inactivar') },
        { value: 'liquidado', label: t('empleados.lista.baja.liquidar') },
    ];

    return (
        <ConfirmModal
            isOpen
            onClose={onClose}
            onConfirm={handleConfirm}
            title={t('empleados.lista.baja.titulo', { nombre: empleado.nombre_completo })}
            confirmLabel={t('empleados.lista.baja.confirmar')}
            cancelLabel={t('common.cancel')}
            variant="danger"
            Icon={UserX}
            isLoading={isSaving}
            message={(
                <div className="flex flex-col gap-3 text-left">
                    <p className="text-sm text-text-secondary">{t('empleados.lista.baja.descripcion')}</p>
                    <div role="radiogroup" className="flex flex-col gap-2">
                        {opciones.map((o) => (
                            <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm font-semibold text-heading">
                                <input
                                    type="radio"
                                    name={groupName}
                                    value={o.value}
                                    checked={estado === o.value}
                                    onChange={() => setEstado(o.value)}
                                    disabled={isSaving}
                                />
                                {o.label}
                            </label>
                        ))}
                    </div>
                    {tieneCompromisos && (
                        <Banner variant="warning" title={t('empleados.warning_compromisos_activos_title')} description={descripcion} />
                    )}
                </div>
            )}
        />
    );
};
