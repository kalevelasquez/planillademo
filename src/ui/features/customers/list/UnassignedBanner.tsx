import React from 'react';
import { useTranslation } from 'react-i18next';
import { Banner } from '../../../components/Banner';
import { Button } from '../../../components/Button';
import type { BannerMode } from './customerListRules';

interface UnassignedBannerProps {
    mode: BannerMode;
    count: number;
    /** El listado esta filtrado a "sin vendedor" (tras "Asignar en grupo"). */
    filtering: boolean;
    onAssignGroup: () => void;
    onShowAll: () => void;
}

/** Aviso de clientes sin vendedor con "Asignar en grupo" / "Ver todos" (ACL-09). */
export const UnassignedBanner: React.FC<UnassignedBannerProps> = ({ mode, count, filtering, onAssignGroup, onShowAll }) => {
    const { t } = useTranslation();

    // Filtrando se mantiene visible aunque ya no queden sin vendedor: es la unica salida a "Ver todos".
    if (filtering) {
        return (
            <Banner
                variant="info"
                title={t('customers.list.banner.showing')}
                action={<Button size="sm" variant="secondary" onClick={onShowAll}>{t('customers.list.banner.viewAll')}</Button>}
            />
        );
    }
    if (mode === 'hidden') return null;
    return (
        <Banner
            variant="warning"
            title={mode === 'all' ? t('customers.list.banner.all') : t('customers.list.banner.some', { count })}
            description={t('customers.list.banner.description')}
            action={<Button size="sm" onClick={onAssignGroup}>{t('customers.list.banner.assignGroup')}</Button>}
        />
    );
};
