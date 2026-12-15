import { create } from 'zustand';
import { orderService } from '../services/orderService';
import { ORDER_STATUS } from '../config/constants';
import { Logger } from '../utils/logger';

interface RefreshParams {
    tenantId: string;
    canPedidos: boolean;
    canDespacho: boolean;
}

interface NavBadgesState {
    /** Pedidos en estado Pending (badge de Pedidos). `undefined` = sin dato. */
    pendingOrders: number | undefined;
    /** Pedidos en estado Approved (badge de Despacho). */
    toDispatch: number | undefined;
    /** Tenant al que pertenecen los conteos actuales. */
    tenantId: string | undefined;
    refresh: (params: RefreshParams) => Promise<void>;
}

// Guarda de secuencia: solo la ultima llamada a refresh puede escribir en el store.
let latestSeq = 0;

export const useNavBadgesStore = create<NavBadgesState>((set, get) => ({
    pendingOrders: undefined,
    toDispatch: undefined,
    tenantId: undefined,

    refresh: async ({ tenantId, canPedidos, canDespacho }) => {
        const seq = ++latestSeq;

        // Sin sesion/tenant o sin permisos: nunca dejar conteos visibles.
        if (!tenantId || (!canPedidos && !canDespacho)) {
            set({ pendingOrders: undefined, toDispatch: undefined, tenantId: undefined });
            return;
        }

        // Aislamiento: al cambiar de tenant se limpian los conteos ANTES de consultar,
        // y un badge sin permiso nunca conserva un valor previo.
        const sameTenant = get().tenantId === tenantId;
        set({
            tenantId,
            pendingOrders: sameTenant && canPedidos ? get().pendingOrders : undefined,
            toDispatch: sameTenant && canDespacho ? get().toDispatch : undefined,
        });

        const [pending, approved] = await Promise.allSettled([
            canPedidos ? orderService.countByStatus(tenantId, ORDER_STATUS.PENDING) : Promise.resolve(undefined),
            canDespacho ? orderService.countByStatus(tenantId, ORDER_STATUS.APPROVED) : Promise.resolve(undefined),
        ]);
        if (seq !== latestSeq) return; // respuesta vieja

        const patch: Partial<NavBadgesState> = {};
        if (pending.status === 'fulfilled') { if (pending.value !== undefined) patch.pendingOrders = pending.value; }
        else Logger.warn('No se pudo cargar el badge de pedidos pendientes', { tenantId, action: 'navBadges_pending' }, pending.reason);
        if (approved.status === 'fulfilled') { if (approved.value !== undefined) patch.toDispatch = approved.value; }
        else Logger.warn('No se pudo cargar el badge de pedidos por despachar', { tenantId, action: 'navBadges_approved' }, approved.reason);

        if (Object.keys(patch).length > 0) set(patch);
    },
}));
