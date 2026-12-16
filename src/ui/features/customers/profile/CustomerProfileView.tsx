import React, { useCallback, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ShoppingCart, UserX } from 'lucide-react';
import { customerService, type Customer } from '../../../../services/customerService';
import { orderService } from '../../../../services/orderService';
import { useOrderStore } from '../../../../store/orderStore';
import { Button } from '../../../components/Button';
import { Skeleton } from '../../../components/Skeleton';
import { HomeBlock } from '../../reports/home/HomeBlock';
import { useHomeQuery, type HomeQueryResult } from '../../reports/home/useHomeQuery';
import { buildCustomerKpis, type CustomerKpis } from './customerKpis';
import { CustomerOrderHistory } from './CustomerOrderHistory';
import { ProfileActionsMenu } from './ProfileActionsMenu';
import { ProfileHeader } from './ProfileHeader';
import { ProfileKpis } from './ProfileKpis';
import { ProfileWhatsappConsent } from './ProfileWhatsappConsent';
import { isUuid } from './profileFormat';
import { useCustomersAccess } from './useCustomersAccess';

const HISTORY_PAGE_SIZE = 10;

const blockStatus = (q: HomeQueryResult<unknown>): 'loading' | 'error' | 'ready' => (q.data ? 'ready' : q.error ? 'error' : 'loading');

const ProfileNotFound: React.FC = () => {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col items-center gap-md py-xl text-center">
            <UserX size={40} className="text-text-secondary opacity-60" />
            <h1 className="text-h2 font-display text-heading">{t('customerProfile.notFound.title')}</h1>
            <p className="text-body text-text-secondary max-w-md">{t('customerProfile.notFound.description')}</p>
            <Link to="/clientes" className="text-primary font-semibold hover:underline">{t('customerProfile.notFound.back')}</Link>
        </div>
    );
};

/** Datos cargados del cliente; el envoltorio distingue "no existe / sin acceso" (customer null) de "cargando". */
interface CustomerResult { customer: Customer | null }

/**
 * Perfil del cliente `/clientes/:id` (R5a, solo staff). Tres bloques independientes (cliente, KPIs, historial) con
 * carga/error/reintento propios; KPIs e historial solo se montan cuando el cliente existe y es visible (RLS).
 */
export const CustomerProfileView: React.FC = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const { id = '' } = useParams<{ id: string }>();
    const { canView, isReady } = useCustomersAccess();
    const { setCustomer } = useOrderStore();
    const [pageState, setPageState] = useState({ id, page: 1 });
    // Pagina por cliente: si cambia el :id con la vista montada se vuelve a la 1 (patron "ajustar estado durante el render").
    const page = pageState.id === id ? pageState.page : 1;
    const setPage = (p: number) => setPageState({ id, page: p });

    const validId = isUuid(id);
    const allowed = isReady && canView && validId;

    const customerFetcher = useCallback(
        (): Promise<CustomerResult> => customerService.getCustomerById(id).then(customer => ({ customer })),
        [id],
    );
    const customerQ = useHomeQuery(customerFetcher, { enabled: allowed });
    const customer = customerQ.data?.customer ?? null;
    const hasCustomer = customer !== null;

    const kpisFetcher = useCallback(
        (): Promise<CustomerKpis> => orderService.getCustomerSaleFacts(id).then(facts => buildCustomerKpis(facts, new Date())),
        [id],
    );
    const kpisQ = useHomeQuery(kpisFetcher, { enabled: allowed && hasCustomer });

    const tenantId = customer?.tenant_id ?? '';
    const historyFetcher = useCallback(
        () => orderService.getCustomerOrderHistory(tenantId, id, page, HISTORY_PAGE_SIZE),
        [tenantId, id, page],
    );
    const historyQ = useHomeQuery(historyFetcher, { enabled: allowed && hasCustomer });

    if (!isReady) {
        return <div data-testid="profile-skeleton" className="flex flex-col gap-md"><Skeleton className="h-40 w-full" /><Skeleton className="h-24 w-full" /></div>;
    }
    if (!canView || !validId) return <ProfileNotFound />;
    if (customerQ.data && customer === null) return <ProfileNotFound />;

    const startOrder = () => {
        if (!customer) return;
        setCustomer(customer);
        navigate('/catalogo');
    };

    return (
        <div className="flex flex-col gap-lg">
            <Link to="/clientes" className="inline-flex items-center gap-xs text-caption font-semibold text-text-secondary hover:text-primary w-fit">
                <ArrowLeft size={14} />{t('customerProfile.back')}
            </Link>

            <HomeBlock
                title={t('customerProfile.blocks.customer')}
                status={blockStatus(customerQ)}
                onRetry={customerQ.retry}
                skeletonClassName="h-40"
                staleError={Boolean(customerQ.data && customerQ.error)}
            >
                {customer && (
                    <ProfileHeader
                        customer={customer}
                        cadence={kpisQ.data?.cadence ?? null}
                        actions={
                            <>
                                <Button onClick={startOrder} className="flex items-center gap-2">
                                    <ShoppingCart size={16} />{t('customerProfile.actions.newOrder')}
                                </Button>
                                <ProfileActionsMenu customer={customer} onChanged={customerQ.retry} />
                            </>
                        }
                    />
                )}
            </HomeBlock>

            {hasCustomer && (
                <>
                    <HomeBlock
                        title={t('customerProfile.blocks.kpis')}
                        status={blockStatus(kpisQ)}
                        onRetry={kpisQ.retry}
                        skeletonClassName="h-28"
                        staleError={Boolean(kpisQ.data && kpisQ.error)}
                    >
                        {kpisQ.data && <ProfileKpis kpis={kpisQ.data} />}
                    </HomeBlock>

                    <HomeBlock
                        title={t('customerProfile.blocks.history')}
                        status={blockStatus(historyQ)}
                        onRetry={historyQ.retry}
                        skeletonClassName="h-64"
                        staleError={Boolean(historyQ.data && historyQ.error)}
                    >
                        {historyQ.data && (
                            <CustomerOrderHistory
                                orders={historyQ.data.data}
                                total={historyQ.data.count}
                                page={page}
                                pageSize={HISTORY_PAGE_SIZE}
                                onPageChange={setPage}
                            />
                        )}
                    </HomeBlock>

                    <ProfileWhatsappConsent customerId={id} />
                </>
            )}
        </div>
    );
};
