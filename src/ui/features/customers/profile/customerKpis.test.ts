import { describe, it, expect } from 'vitest';
import { buildCustomerKpis, type SaleFact } from './customerKpis';

// Lunes 2026-12-14 12:00 SV (= 18:00 UTC). Los lunes anteriores: 07/12, 30/11, 23/11.
const NOW = new Date('2026-12-14T18:00:00Z');
const f = (iso: string, total = 10): SaleFact => ({ created_at: iso, total_amount: total });
/** Mediodia SV de una fecha YYYY-MM-DD (18:00 UTC), lejos de los limites del dia. */
const noon = (ymd: string, total = 10): SaleFact => f(`${ymd}T18:00:00Z`, total);

describe('buildCustomerKpis - totales (ACP-04)', () => {
    it('suma todos los montos y cuenta los pedidos', () => {
        const k = buildCustomerKpis([noon('2026-12-01', 100), noon('2026-12-05', 50.5)], NOW);
        expect(k.totalAmount).toBe(150.5);
        expect(k.saleCount).toBe(2);
    });

    it('sin ventas: ceros, sin cadencia y sin ultima compra', () => {
        expect(buildCustomerKpis([], NOW)).toEqual({ totalAmount: 0, saleCount: 0, cadence: null, lastSale: null });
    });

    it('suma mas de 1000 filas completas (1250)', () => {
        const facts = Array.from({ length: 1250 }, (_, i) => noon('2026-11-01', i % 2 === 0 ? 2 : 1));
        const k = buildCustomerKpis(facts, NOW);
        expect(k.saleCount).toBe(1250);
        expect(k.totalAmount).toBe(1875);
    });
});

describe('buildCustomerKpis - cadencia (ACP-05)', () => {
    it('comprador semanal de los lunes: cada 7 dias, lunes (weekday 1)', () => {
        const k = buildCustomerKpis([noon('2026-11-23'), noon('2026-11-30'), noon('2026-12-07'), noon('2026-12-14')], NOW);
        expect(k.cadence).toEqual({ days: 7, weekday: 1 });
    });

    it('pedido del martes 03:00 UTC cuenta como lunes en SV (21:00 del lunes)', () => {
        const k = buildCustomerKpis([f('2026-11-24T03:00:00Z'), noon('2026-11-30'), noon('2026-12-07')], NOW);
        // lunes 23/11 (SV), 30/11, 07/12 -> 3 dias, brechas 7 y 7
        expect(k.cadence).toEqual({ days: 7, weekday: 1 });
    });

    it('menos de 3 pedidos: sin cadencia', () => {
        expect(buildCustomerKpis([noon('2026-12-01'), noon('2026-12-08')], NOW).cadence).toBeNull();
    });

    it('3 pedidos pero solo 2 dias distintos: sin cadencia', () => {
        const k = buildCustomerKpis([noon('2026-12-01'), f('2026-12-01T20:00:00Z'), noon('2026-12-08')], NOW);
        expect(k.saleCount).toBe(3);
        expect(k.cadence).toBeNull();
    });

    it('empate de dia de la semana (2 lunes y 2 jueves): cadencia sin dia', () => {
        // lun 23/11, jue 26/11, lun 30/11, jue 03/12 -> brechas 3,4,3 -> mediana 3
        const k = buildCustomerKpis([noon('2026-11-23'), noon('2026-11-26'), noon('2026-11-30'), noon('2026-12-03')], NOW);
        expect(k.cadence).toEqual({ days: 3, weekday: null });
    });

    it('mediana resiste un hueco atipico y redondea (brechas 2,2,30 -> 2; 1,2 -> 2)', () => {
        const outlier = buildCustomerKpis([noon('2026-10-01'), noon('2026-10-03'), noon('2026-10-05'), noon('2026-11-04')], NOW);
        expect(outlier.cadence?.days).toBe(2);
        const rounded = buildCustomerKpis([noon('2026-12-01'), noon('2026-12-02'), noon('2026-12-04')], NOW);
        expect(rounded.cadence?.days).toBe(2); // mediana de [1,2] = 1.5 -> 2
    });

    it('minimo 1 dia aunque la mediana redondee a 0 y los pedidos del mismo dia cuentan como una compra', () => {
        const k = buildCustomerKpis([noon('2026-12-01'), noon('2026-12-02'), noon('2026-12-03'), f('2026-12-03T19:00:00Z')], NOW);
        expect(k.saleCount).toBe(4);
        expect(k.cadence).toEqual({ days: 1, weekday: null });
    });

    it('el dia SV manda, no el UTC: 05:59 UTC es el dia anterior en SV', () => {
        // 2026-12-02T05:59Z = 2026-12-01 23:59 SV (martes); 2026-12-02T06:00Z = 2026-12-02 00:00 SV
        const k = buildCustomerKpis([f('2026-12-02T05:59:00Z'), f('2026-12-02T06:00:00Z'), f('2026-12-09T06:00:00Z')], NOW);
        // dias SV: 01/12, 02/12, 09/12 -> brechas 1 y 7 -> mediana 4
        expect(k.cadence?.days).toBe(4);
    });
});

describe('buildCustomerKpis - ultima compra (ACP-06)', () => {
    it('hace 20 dias: ultima venta 2026-11-24 SV, hoy 2026-12-14 SV', () => {
        const k = buildCustomerKpis([noon('2026-11-24')], NOW);
        expect(k.lastSale).toEqual({ iso: '2026-11-24T18:00:00Z', daysAgo: 20 });
    });

    it('hoy: daysAgo 0 aunque el instante UTC ya sea otro dia', () => {
        // ahora = 2026-12-15T04:00Z = 14/12 22:00 SV; venta 14/12 13:00 SV
        const k = buildCustomerKpis([f('2026-12-14T19:00:00Z')], new Date('2026-12-15T04:00:00Z'));
        expect(k.lastSale?.daysAgo).toBe(0);
    });

    it('toma la mas reciente sin importar el orden de entrada', () => {
        const k = buildCustomerKpis([noon('2026-12-10'), noon('2026-12-12'), noon('2026-12-01')], NOW);
        expect(k.lastSale).toEqual({ iso: '2026-12-12T18:00:00Z', daysAgo: 2 });
    });
});
