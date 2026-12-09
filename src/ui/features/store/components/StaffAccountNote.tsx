import React from 'react';
import { useTranslation } from 'react-i18next';
import { Info } from 'lucide-react';

/** Nota informativa para login/registro de tienda cuando el navegador tiene sesion de empleado. */
export const StaffAccountNote: React.FC = () => {
    const { t } = useTranslation();
    return (
        <p
            role="note"
            className="mb-lg flex items-start gap-2 rounded-md border border-primary/20 bg-primary-light px-md py-sm text-sm text-primary"
        >
            <Info size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>{t('store.account.staffSessionNote')}</span>
        </p>
    );
};
