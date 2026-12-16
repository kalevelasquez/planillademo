import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../../../store/authStore';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { Skeleton } from '../../components/Skeleton';
import { AttentionCards } from './home/AttentionCards';
import { HomeEmpty } from './home/HomeEmpty';
import { HomeGreeting } from './home/HomeGreeting';
import { RecentOrders } from './home/RecentOrders';
import { SalesPanel } from './home/SalesPanel';
import { SellFirstList } from './home/SellFirstList';
import { SellersPanel } from './home/SellersPanel';
import { useAttention } from './home/useAttention';
import { useHomeAccess } from './home/useHomeAccess';
import { useHomeClock } from './home/useHomeClock';
import { useHomeSellers } from './home/useHomeSellers';
import { useRecentOrders } from './home/useRecentOrders';
import { useSalesPanel, type SalesPeriod } from './home/useSalesPanel';
import { useSellFirst } from './home/useSellFirst';

const normalizeRoles = (profile: { roles?: unknown; role?: unknown } | null): string[] => {
    const raw = Array.isArray(profile?.roles) ? profile.roles : (profile?.role ? [profile.role] : []);
    return Array.from(new Set(raw.map(r => String(r).toLowerCase().trim())));
};

const latest = (dates: Array<Date | null>): Date | null =>
    dates.reduce<Date | null>((acc, d) => (d && (!acc || d > acc) ? d : acc), null);

/**
 * Inicio. Contenedor delgado: acceso por permisos, un reloj de polling y el periodo de Ventas. Cada bloque carga
 * y falla por su cuenta (ver `home/`). "Actualizado a la ..." = ultimo refresh EXITOSO entre los bloques.
 *
 * Layout (PDF p. 2): fila "Requiere atencion" a todo el ancho; debajo una grilla de 3 columnas en desktop (Ventas
 * 2/3 + Vender primero 1/3, y debajo Ultimos pedidos 2/3 + Ventas por vendedor 1/3). En movil es UNA columna en el
 * orden del DOM: atencion, Ventas, Vender primero, Ultimos pedidos, Ventas por vendedor.
 */
export const DashboardView: React.FC = () => {
    const { t } = useTranslation();
    const { profile } = useAuthStore();
    const tenantId = profile?.tenant_id ?? '';
    const userId = profile?.id ?? '';
    const rolesKey = normalizeRoles(profile).join('|');
    const roles = useMemo(() => (rolesKey ? rolesKey.split('|') : []), [rolesKey]);

    const { access, isReady, error: accessError, retry: retryAccess } = useHomeAccess({ tenantId, roles });
    const { tick, updatedAt: now } = useHomeClock();
    const [days, setDays] = useState<SalesPeriod>(7);

    const attention = useAttention({ tenantId, access, now, tick });
    const sales = useSalesPanel({ tenantId, userId, roles, days, now, enabled: access.orders, tick });
    const sellFirst = useSellFirst({ enabled: access.inventory, tick });
    const recent = useRecentOrders({ tenantId, enabled: access.orders, tick });
    const sellers = useHomeSellers({ tenantId, days, now, enabled: access.orders, tick });

    const showAttention = access.approveOrders || access.dispatch || access.inventory;
    const showGrid = access.orders || access.inventory;
    const lastRefresh = latest([
        showAttention ? attention.updatedAt : null,
        access.orders ? sales.updatedAt : null,
        access.inventory ? sellFirst.updatedAt : null,
        access.orders ? recent.updatedAt : null,
        access.orders ? sellers.updatedAt : null,
    ]);

    return (
        <div className="flex flex-col gap-6 p-md md:p-lg animate-in fade-in duration-500">
            <HomeGreeting now={now} updatedAt={lastRefresh} fullName={profile?.full_name} />
            {!isReady ? (
                <div data-testid="home-access-skeleton" className="flex flex-col gap-6">
                    <Skeleton className="h-28 w-full" />
                    <Skeleton className="h-96 w-full" />
                </div>
            ) : accessError ? (
                <Banner
                    variant="error"
                    title={t('home.error.title')}
                    action={<Button variant="outline-secondary" size="sm" onClick={retryAccess}>{t('home.error.retry')}</Button>}
                />
            ) : (
                <>
                    {showAttention && <AttentionCards state={attention} />}
                    {showGrid && (
                        <div data-testid="home-grid" className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                            {access.orders && (
                                <SalesPanel days={days} onDaysChange={setDays} state={sales} className={access.inventory ? 'lg:col-span-2' : 'lg:col-span-3'} />
                            )}
                            {access.inventory && (
                                <SellFirstList state={sellFirst} now={now} className={access.orders ? 'lg:col-span-1' : 'lg:col-span-3'} />
                            )}
                            {access.orders && <RecentOrders state={recent} className="lg:col-span-2" />}
                            {access.orders && <SellersPanel days={days} state={sellers} className="lg:col-span-1" />}
                        </div>
                    )}
                    {!showAttention && !showGrid && <HomeEmpty />}
                </>
            )}
        </div>
    );
};
