import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ROUTES } from '../../../../config/storePaths';
import { useMyOrders } from '../hooks/useMyOrders';
import { useReorder, type ReorderOutcome } from '../hooks/useReorder';
import { OrderStatusList } from '../components/OrderStatusList';
import { StoreNotice } from '../components/StoreNotice';
import { storeErrorMessage } from '../utils/storeErrors';
import { SECONDARY_LINK_BTN } from '../utils/storeStyles';
import { MAX_ORDER_ITEMS, StoreError, type MyOrder } from '../../../../services/storeService';

const CART_PATH = `${ROUTES.STORE}/carrito`;

type ReorderFeedback = { kind: 'outcome'; outcome: ReorderOutcome } | { kind: 'error'; error: StoreError };

interface MyOrdersSectionProps {
    /** `h1` cuando es la pagina propia; `h2` cuando va dentro de /cuenta. */
    asPage?: boolean;
}

/** Container de "Mis pedidos". */
export const MyOrdersSection: React.FC<MyOrdersSectionProps> = ({ asPage = false }) => {
    const { t } = useTranslation();
    const { status, orders, reload } = useMyOrders();
    const { reorder } = useReorder();
    const navigate = useNavigate();
    const [reorderingId, setReorderingId] = useState<string | null>(null);
    const [feedback, setFeedback] = useState<ReorderFeedback | null>(null);
    const Heading = asPage ? 'h1' : 'h2';

    /** Todo disponible => directo al carrito; si falta algo, se queda aqui para mostrar la lista. */
    const handleReorder = async (order: MyOrder) => {
        if (reorderingId !== null) return;
        setFeedback(null);
        setReorderingId(order.id ?? order.orderNumber);
        try {
            const outcome = await reorder(order);
            if (outcome.addedCount > 0 && outcome.unavailable.length === 0 && outcome.overLimit.length === 0) {
                navigate(CART_PATH);
                return;
            }
            setFeedback({ kind: 'outcome', outcome });
        } catch (e) {
            setFeedback({ kind: 'error', error: e instanceof StoreError ? e : new StoreError('store.errors.generic') });
        } finally {
            setReorderingId(null);
        }
    };

    return (
        <section aria-labelledby="my-orders-title" className="flex flex-col gap-md">
            <Heading id="my-orders-title" className="font-display text-2xl">
                {t('store.orders.title')}
            </Heading>

            {status === 'loading' && (
                <div role="status" className="flex justify-center py-8">
                    <span className="sr-only">{t('store.orders.loading')}</span>
                    <div aria-hidden="true" className="h-8 w-8 animate-spin rounded-full border-t-2 border-primary" />
                </div>
            )}

            {status === 'error' && (
                <StoreNotice tone="error" message={storeErrorMessage(t, new StoreError('store.errors.generic'))}>
                    <button
                        type="button"
                        onClick={reload}
                        className="mt-sm inline-flex h-11 items-center rounded-full bg-primary px-lg font-semibold text-white hover:bg-primary-dark"
                    >
                        {t('store.orders.retry')}
                    </button>
                </StoreNotice>
            )}

            {status === 'ready' && orders.length === 0 && <p className="text-text-secondary">{t('store.orders.empty')}</p>}
            {status === 'ready' && feedback?.kind === 'error' && (
                <StoreNotice tone="error" message={storeErrorMessage(t, feedback.error)} />
            )}
            {status === 'ready' && feedback?.kind === 'outcome' && (
                <StoreNotice
                    message={feedback.outcome.addedCount > 0 ? t('store.orders.reorder.added', { count: feedback.outcome.addedCount }) : t('store.orders.reorder.none')}
                >
                    {feedback.outcome.unavailable.length > 0 && (
                        <p className="text-sm text-text-secondary">
                            {t('store.orders.reorder.unavailable', { count: feedback.outcome.unavailable.length, list: feedback.outcome.unavailable.join(', ') })}
                        </p>
                    )}
                    {feedback.outcome.overLimit.length > 0 && (
                        <p className="text-sm text-text-secondary">
                            {t('store.orders.reorder.overLimit', { max: MAX_ORDER_ITEMS, list: feedback.outcome.overLimit.join(', ') })}
                        </p>
                    )}
                    {feedback.outcome.addedCount > 0 && (
                        <Link to={CART_PATH} className={SECONDARY_LINK_BTN}>
                            {t('store.orders.reorder.viewCart')}
                        </Link>
                    )}
                </StoreNotice>
            )}
            {status === 'ready' && orders.length > 0 && (
                <OrderStatusList orders={orders} onReorder={handleReorder} reorderingId={reorderingId} />
            )}
        </section>
    );
};

const MyOrdersPage: React.FC = () => (
    <div className="mx-auto w-full max-w-[48rem] px-md py-8 md:px-lg md:py-12">
        <MyOrdersSection asPage />
    </div>
);

export default MyOrdersPage;
