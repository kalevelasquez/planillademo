import React from 'react';
import { useTranslation } from 'react-i18next';
import { LayoutDashboard } from 'lucide-react';

/** Bienvenida minima para quien no puede ver ningun bloque del Inicio (solo saludo + este mensaje). */
export const HomeEmpty: React.FC = () => {
    const { t } = useTranslation();
    return (
        <div className="flex items-center gap-3 rounded-lg border border-border bg-surface-paper p-6">
            <LayoutDashboard size={24} aria-hidden="true" className="shrink-0 text-text-tertiary" />
            <div className="flex flex-col">
                <span className="font-semibold text-heading">{t('home.empty.title')}</span>
                <span className="text-sm text-text-secondary">{t('home.empty.description')}</span>
            </div>
        </div>
    );
};
