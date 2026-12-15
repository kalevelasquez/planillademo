import { describe, it, expect, vi, beforeEach } from 'vitest';

const countByStatus = vi.fn();
vi.mock('../services/orderService', () => ({
    orderService: { countByStatus: (...a: unknown[]) => countByStatus(...a) },
}));
const warn = vi.fn();
vi.mock('../utils/logger', () => ({ Logger: { warn: (...a: unknown[]) => warn(...a), error: vi.fn(), info: vi.fn() } }));

import { useNavBadgesStore } from './navBadgesStore';

const deferred = <T,>() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
};

describe('navBadgesStore.refresh', () => {
    beforeEach(() => {
        countByStatus.mockReset();
        warn.mockReset();
        useNavBadgesStore.setState({ pendingOrders: undefined, toDispatch: undefined, tenantId: undefined });
    });

    it('consulta Pending y Approved con el tenant y guarda los conteos', async () => {
        countByStatus.mockImplementation(async (_t: string, s: string) => (s === 'Pending' ? 5 : 3));
        await useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: true, canDespacho: true });

        expect(countByStatus).toHaveBeenCalledWith('t1', 'Pending');
        expect(countByStatus).toHaveBeenCalledWith('t1', 'Approved');
        expect(countByStatus).toHaveBeenCalledWith('t1', 'In Preparation');
        expect(useNavBadgesStore.getState().pendingOrders).toBe(5);
        expect(useNavBadgesStore.getState().toDispatch).toBe(6);
    });

    it('Despacho = Approved + In Preparation (9 + 2 = 11)', async () => {
        countByStatus.mockImplementation(async (_t: string, s: string) => (s === 'Approved' ? 9 : s === 'In Preparation' ? 2 : 0));
        await useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: false, canDespacho: true });
        expect(useNavBadgesStore.getState().toDispatch).toBe(11);
    });

    it('solo hay pedidos en un estado -> ese conteo', async () => {
        countByStatus.mockImplementation(async (_t: string, s: string) => (s === 'In Preparation' ? 4 : 0));
        await useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: false, canDespacho: true });
        expect(useNavBadgesStore.getState().toDispatch).toBe(4);
    });

    it('falla una de las dos consultas de Despacho -> conserva el valor previo (sin badge parcial)', async () => {
        countByStatus.mockResolvedValue(5);
        await useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: false, canDespacho: true });
        expect(useNavBadgesStore.getState().toDispatch).toBe(10);
        countByStatus.mockImplementation(async (_t: string, s: string) => {
            if (s === 'In Preparation') throw new Error('x');
            return 1;
        });
        await useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: false, canDespacho: true });
        expect(useNavBadgesStore.getState().toDispatch).toBe(10);
        expect(warn).toHaveBeenCalled();
    });

    describe('refetch', () => {
        it('sin parametros recordados (sesion vacia) no consulta', async () => {
            await useNavBadgesStore.getState().refresh({ tenantId: '', canPedidos: false, canDespacho: false });
            await useNavBadgesStore.getState().refetch();
            expect(countByStatus).not.toHaveBeenCalled();
        });

        it('re-ejecuta con los ultimos parametros y no borra el badge de Pedidos', async () => {
            countByStatus.mockImplementation(async (_t: string, s: string) => (s === 'Pending' ? 5 : 3));
            await useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: true, canDespacho: true });
            countByStatus.mockClear();
            countByStatus.mockImplementation(async (_t: string, s: string) => (s === 'Pending' ? 5 : 1));
            await useNavBadgesStore.getState().refetch();
            expect(countByStatus).toHaveBeenCalledWith('t1', 'Pending');
            expect(countByStatus).toHaveBeenCalledWith('t1', 'In Preparation');
            expect(useNavBadgesStore.getState().pendingOrders).toBe(5);
            expect(useNavBadgesStore.getState().toDispatch).toBe(2);
        });

        it('tras logout (sin tenant) no consulta', async () => {
            countByStatus.mockResolvedValue(1);
            await useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: true, canDespacho: true });
            await useNavBadgesStore.getState().refresh({ tenantId: '', canPedidos: true, canDespacho: true });
            countByStatus.mockClear();
            await useNavBadgesStore.getState().refetch();
            expect(countByStatus).not.toHaveBeenCalled();
        });
    });

    it('canPedidos=false -> no consulta Pending', async () => {
        countByStatus.mockResolvedValue(2);
        await useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: false, canDespacho: true });
        expect(countByStatus).not.toHaveBeenCalledWith('t1', 'Pending');
        expect(countByStatus).toHaveBeenCalledWith('t1', 'Approved');
        expect(useNavBadgesStore.getState().pendingOrders).toBeUndefined();
        expect(useNavBadgesStore.getState().toDispatch).toBe(4);
    });

    it('canDespacho=false -> no consulta Approved', async () => {
        countByStatus.mockResolvedValue(4);
        await useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: true, canDespacho: false });
        expect(countByStatus).not.toHaveBeenCalledWith('t1', 'Approved');
        expect(countByStatus).not.toHaveBeenCalledWith('t1', 'In Preparation');
        expect(useNavBadgesStore.getState().pendingOrders).toBe(4);
        expect(useNavBadgesStore.getState().toDispatch).toBeUndefined();
    });

    it('sin permisos o sin tenant -> sin consultas', async () => {
        await useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: false, canDespacho: false });
        await useNavBadgesStore.getState().refresh({ tenantId: '', canPedidos: true, canDespacho: true });
        expect(countByStatus).not.toHaveBeenCalled();
    });

    it('cero se guarda como 0', async () => {
        countByStatus.mockResolvedValue(0);
        await useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: true, canDespacho: true });
        expect(useNavBadgesStore.getState().pendingOrders).toBe(0);
        expect(useNavBadgesStore.getState().toDispatch).toBe(0);
    });

    it('resultado de una peticion vieja se descarta (stale seq)', async () => {
        const first = deferred<number>();
        countByStatus.mockImplementationOnce(() => first.promise); // 1a llamada, Pending
        countByStatus.mockResolvedValue(9);
        const slow = useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: true, canDespacho: false });
        await useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: true, canDespacho: false });
        expect(useNavBadgesStore.getState().pendingOrders).toBe(9);

        first.resolve(1);
        await slow;
        expect(useNavBadgesStore.getState().pendingOrders).toBe(9);
    });

    it('error: Logger.warn, conserva el valor previo y no lanza', async () => {
        countByStatus.mockResolvedValue(7);
        await useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: true, canDespacho: true });

        countByStatus.mockRejectedValue(new Error('offline'));
        await expect(
            useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: true, canDespacho: true }),
        ).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalled();
        expect(useNavBadgesStore.getState().pendingOrders).toBe(7);
        expect(useNavBadgesStore.getState().toDispatch).toBe(14);
    });

    it('fallo de una sola consulta no borra la otra', async () => {
        countByStatus.mockImplementation(async (_t: string, s: string) => {
            if (s === 'Pending') throw new Error('x');
            return 3;
        });
        await useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: true, canDespacho: true });
        expect(useNavBadgesStore.getState().pendingOrders).toBeUndefined();
        expect(useNavBadgesStore.getState().toDispatch).toBe(6);
    });

    describe('aislamiento entre tenants / sesiones', () => {
        it('cambio de tenant con fallo en la nueva consulta -> no muestra conteos del tenant anterior', async () => {
            countByStatus.mockResolvedValue(8);
            await useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: true, canDespacho: true });

            countByStatus.mockRejectedValue(new Error('offline'));
            await useNavBadgesStore.getState().refresh({ tenantId: 't2', canPedidos: true, canDespacho: true });
            expect(useNavBadgesStore.getState().pendingOrders).toBeUndefined();
            expect(useNavBadgesStore.getState().toDispatch).toBeUndefined();
        });

        it('cambio de tenant -> limpia de inmediato, antes de que respondan las consultas', async () => {
            countByStatus.mockResolvedValue(8);
            await useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: true, canDespacho: true });

            const pending = deferred<number>();
            countByStatus.mockImplementation(() => pending.promise);
            const p = useNavBadgesStore.getState().refresh({ tenantId: 't2', canPedidos: true, canDespacho: true });
            expect(useNavBadgesStore.getState().pendingOrders).toBeUndefined();
            expect(useNavBadgesStore.getState().toDispatch).toBeUndefined();
            pending.resolve(2);
            await p;
            expect(useNavBadgesStore.getState().pendingOrders).toBe(2);
        });

        it('sin permiso -> borra el conteo previo de ese badge', async () => {
            countByStatus.mockResolvedValue(6);
            await useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: true, canDespacho: true });

            await useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: false, canDespacho: true });
            expect(useNavBadgesStore.getState().pendingOrders).toBeUndefined();
            expect(useNavBadgesStore.getState().toDispatch).toBe(12);
        });

        it('sin tenant (logout) o sin ningun permiso -> limpia todo', async () => {
            countByStatus.mockResolvedValue(6);
            await useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: true, canDespacho: true });
            await useNavBadgesStore.getState().refresh({ tenantId: '', canPedidos: true, canDespacho: true });
            expect(useNavBadgesStore.getState().pendingOrders).toBeUndefined();
            expect(useNavBadgesStore.getState().toDispatch).toBeUndefined();

            await useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: true, canDespacho: true });
            await useNavBadgesStore.getState().refresh({ tenantId: 't1', canPedidos: false, canDespacho: false });
            expect(useNavBadgesStore.getState().pendingOrders).toBeUndefined();
            expect(useNavBadgesStore.getState().toDispatch).toBeUndefined();
        });
    });
});
