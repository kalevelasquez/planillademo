import { describe, expect, it } from 'vitest';
import {
    FLOW_TTL_MS, MAX_CART_LINES, isExpired, reduce, type BotContext, type FlowEvent, type FlowState, type ProductOption,
} from './whatsappOrderFlow.ts';

const NOW = new Date('2026-12-16T12:00:00.000Z');
const FID = '11111111-1111-4111-8111-111111111111';

const ctxE1: BotContext = { customer: null, wa_id: '50370000000', utility: null, marketing: null };
const ctxE2: BotContext = {
    customer: { id: 'c1', name: 'Ana Pérez', address: 'Col. Escalón #5', status: 'active' }, wa_id: '50370000000', utility: 'opted_in', marketing: 'opted_in',
};

const opt = (n: number, over: Partial<ProductOption> = {}): ProductOption => ({
    product_key: `k${n}`, name: `Aguacate ${n}`, caliber: `C${n}`, quality: 'Premium', sale_unit: 'caja', price: 10 + n, available: 20, ...over,
});
const options5 = [1, 2, 3, 4, 5].map((n) => opt(n));

const msg = (text: string, wamid = 'w1'): FlowEvent => ({ type: 'message', text, wamid, fid: FID });
const step = (s: FlowState | null, e: FlowEvent, now = NOW) => reduce(s, e, now);

/** Lleva un flujo nuevo hasta una situacion dada, encadenando eventos (los efectos se resuelven con el evento dado). */
function start(ctx: BotContext, text = 'hola'): FlowState {
    const a = step(null, msg(text));
    expect(a.effects).toEqual([{ type: 'context' }]);
    const b = step(a.state, { type: 'context_result', ctx });
    return b.state!;
}
function toPick(ctx: BotContext = ctxE1): FlowState {
    let s = start(ctx);
    s = step(s, msg('aguacate')).state!;
    return step(s, { type: 'search_result', options: options5 }).state!;
}
function toQty(ctx: BotContext = ctxE1): FlowState {
    return step(toPick(ctx), msg('2')).state!;
}
function toMore(ctx: BotContext = ctxE1, qty = '3'): FlowState {
    return step(toQty(ctx), msg(qty)).state!;
}
function toSummary(ctx: BotContext = ctxE1): FlowState {
    return step(toMore(ctx), msg('no')).state!;
}

describe('inicio del flujo (greeting)', () => {
    it('numero nuevo: pide contexto y luego saluda pidiendo el producto (E1)', () => {
        const a = step(null, msg('hola'));
        expect(a.replies).toEqual([]);
        expect(a.state).not.toBeNull();
        const b = step(a.state, { type: 'context_result', ctx: ctxE1 });
        expect(b.replies).toHaveLength(1);
        expect(b.replies[0]).toMatch(/producto/i);
        expect(b.state).toMatchObject({ v: 1, fid: FID, step: 'search', known: false, items: [], askUtility: true, askMarketing: true, updated_at: NOW.toISOString() });
        expect(b.state?.customerName).toBeUndefined();
    });

    it('cliente conocido: saluda por nombre (E2) y no pide nombre', () => {
        const s = start(ctxE2);
        expect(s.known).toBe(true);
        expect(s.customerName).toBe('Ana Pérez');
        expect(s.savedAddress).toBe('Col. Escalón #5');
    });
    it('saludo E2 incluye el nombre', () => {
        const a = step(null, msg('hola'));
        const b = step(a.state, { type: 'context_result', ctx: ctxE2 });
        expect(b.replies[0]).toContain('Ana');
    });

    it('askUtility: NULL o minimal -> true; opted_in/opted_out -> false. askMarketing: solo NULL', () => {
        expect(start({ ...ctxE1, utility: 'minimal', marketing: 'opted_out' })).toMatchObject({ askUtility: true, askMarketing: false });
        expect(start({ ...ctxE1, utility: 'opted_in', marketing: null })).toMatchObject({ askUtility: false, askMarketing: true });
        expect(start({ ...ctxE1, utility: 'opted_out', marketing: 'opted_in' })).toMatchObject({ askUtility: false, askMarketing: false });
    });

    it('SALIR/CONFIRMAR/SI sin flujo activo = flujo nuevo con saludo (no se ignoran ni se interpretan)', () => {
        for (const t of ['salir', 'confirmar', 'si']) {
            const a = step(null, msg(t));
            expect(a.effects).toEqual([{ type: 'context' }]);
        }
    });

    it('"Pedido: 123" -> consulta el pedido de tienda antes de saludar; 3a: recibido + sin saludo', () => {
        const a = step(null, msg('Hola! Pedido: 123'));
        expect(a.effects).toEqual([{ type: 'context' }]);
        const b = step(a.state, { type: 'context_result', ctx: ctxE2 });
        expect(b.effects).toEqual([{ type: 'lookup_store_order', number: '123' }]);
        expect(b.replies).toEqual([]);
        const c = step(b.state, { type: 'store_order_result', found: true, orderNumber: '123' });
        expect(c.replies[0]).toContain('¡Recibimos tu pedido N.º 123! ✅');
        expect(c.effects).toEqual([]);
        // ctxE2: utility y marketing ya respondidos -> sin preguntas de consentimiento
        expect(c.state).toBeNull();
    });

    it('3a con consentimientos sin responder -> pregunta (a) a continuacion', () => {
        const a = step(null, msg('Pedido: 9'));
        const b = step(a.state, { type: 'context_result', ctx: ctxE1 });
        const c = step(b.state, { type: 'store_order_result', found: true, orderNumber: '9' });
        expect(c.replies).toHaveLength(2);
        expect(c.replies[0]).toContain('N.º 9');
        expect(c.replies[1]).toMatch(/avisos|estado/i);
        expect(c.state?.step).toBe('ask_updates');
    });

    it('telefono ambiguo (ctx.ambiguous): silencio total, sin estado ni respuestas (9.4)', () => {
        const a = step(null, msg('hola'));
        const b = step(a.state, { type: 'context_result', ctx: { ...ctxE1, ambiguous: true } });
        expect(b.state).toBeNull();
        expect(b.replies).toEqual([]);
        expect(b.effects).toEqual([]);
    });

    it('3b pedido no encontrado/ajeno: "No encontramos el pedido" y sigue con el saludo (sin datos del pedido)', () => {
        const a = step(null, msg('Pedido: 123'));
        const b = step(a.state, { type: 'context_result', ctx: ctxE1 });
        const c = step(b.state, { type: 'store_order_result', found: false });
        expect(c.replies[0]).toContain('No encontramos el pedido');
        expect(c.replies[0]).not.toContain('123');
        expect(c.replies[1]).toMatch(/producto/i);
        expect(c.state?.step).toBe('search');
    });

    it('3c mensaje de tienda sin numero: "no quedo registrado" + saludo', () => {
        const a = step(null, msg('Pedido:'));
        const b = step(a.state, { type: 'context_result', ctx: ctxE1 });
        expect(b.effects).toEqual([]);
        expect(b.replies[0]).toMatch(/no quedó registrado/);
        expect(b.replies[1]).toMatch(/producto/i);
        expect(b.state?.step).toBe('search');
    });
});

describe('expiracion 24 h (D4, "Abandoned flow")', () => {
    it('isExpired: > 24 h expira; <= 24 h no', () => {
        const s = { updated_at: new Date(NOW.getTime() - FLOW_TTL_MS - 1).toISOString() } as FlowState;
        expect(isExpired(s, NOW)).toBe(true);
        expect(isExpired({ updated_at: new Date(NOW.getTime() - FLOW_TTL_MS).toISOString() } as FlowState, NOW)).toBe(false);
        expect(isExpired({ updated_at: 'basura' } as FlowState, NOW)).toBe(true);
    });
    it('flujo de hace 25 h: no se envia nada del viejo y el mensaje inicia un flujo nuevo', () => {
        const old = { ...toSummary(), updated_at: new Date(NOW.getTime() - 25 * 3600_000).toISOString() };
        const r = step(old, msg('confirmar'));
        expect(r.replies).toEqual([]);
        expect(r.effects).toEqual([{ type: 'context' }]);
        expect(r.state?.items).toEqual([]);
        expect(r.state?.fid).toBe(FID);
    });
});

describe('busqueda y seleccion (pick)', () => {
    it('texto libre en search -> efecto search', () => {
        const s = start(ctxE1);
        const r = step(s, msg('  aguacate  '));
        expect(r.effects).toEqual([{ type: 'search', query: 'aguacate' }]);
    });
    it('5 opciones numeradas con precio aprox. y unidad', () => {
        let s = start(ctxE1);
        s = step(s, msg('aguacate')).state!;
        const r = step(s, { type: 'search_result', options: options5 });
        expect(r.state?.step).toBe('pick');
        expect(r.state?.options).toHaveLength(5);
        for (let i = 1; i <= 5; i++) expect(r.replies[0]).toContain(`${i}.`);
        expect(r.replies[0]).toContain('aprox.');
        expect(r.replies[0]).toContain('caja');
    });
    it('sin resultados: pide otra palabra y no cambia el paso', () => {
        const s = step(start(ctxE1), msg('xyz')).state!;
        const r = step(s, { type: 'search_result', options: [] });
        expect(r.state?.step).toBe('search');
        expect(r.replies[0]).toMatch(/otra palabra|otro nombre|probá/i);
    });
    it('opcion invalida ("9", "0") re-pregunta las opciones sin seleccionar', () => {
        const s = toPick();
        for (const t of ['9', '0']) {
            const r = step(s, msg(t));
            expect(r.state?.step).toBe('pick');
            expect(r.state?.selected).toBeUndefined();
            expect(r.replies[0]).toContain('1.');
            expect(r.effects).toEqual([]);
        }
    });
    it('numero valido selecciona y pregunta cantidad con la unidad EFECTIVA ("cajas")', () => {
        const r = step(toPick(), msg('2'));
        expect(r.state?.step).toBe('qty');
        expect(r.state?.selected?.product_key).toBe('k2');
        expect(r.replies[0]).toMatch(/cajas/);
        expect(r.replies[0]).not.toMatch(/bolsas|unidades/);
    });
    it('texto nuevo en pick = nueva busqueda', () => {
        const r = step(toPick(), msg('mango'));
        expect(r.effects).toEqual([{ type: 'search', query: 'mango' }]);
    });
    it('SI/NO en pick re-pregunta (no busca "si")', () => {
        for (const t of ['si', 'no']) {
            const r = step(toPick(), msg(t));
            expect(r.effects).toEqual([]);
            expect(r.replies[0]).toContain('1.');
        }
    });
    it('sin resultados en pick: mantiene opciones anteriores', () => {
        const s = toPick();
        const r1 = step(s, msg('zzz'));
        const r2 = step(r1.state, { type: 'search_result', options: [] });
        expect(r2.state?.step).toBe('pick');
        expect(r2.state?.options).toHaveLength(5);
    });
});

describe('cantidad, stock y unidad', () => {
    it('cantidad invalida (0, -1, 1.5, abc, 501) re-pregunta sin cambiar estado', () => {
        const s = toQty();
        for (const t of ['0', '-1', '1.5', 'abc', '501', '']) {
            const r = step(s, msg(t));
            expect(r.state?.step).toBe('qty');
            expect(r.state?.items).toEqual([]);
            expect(r.effects).toEqual([]);
            expect(r.replies[0]).toMatch(/cantidad|cajas/i);
        }
    });
    it('SI en qty (sin pregunta pendiente) es entrada del flujo: re-pregunta ("SI during the flow")', () => {
        const r = step(toQty(), msg('SI'));
        expect(r.state?.step).toBe('qty');
        expect(r.effects).toEqual([]);
    });
    it('cantidad valida agrega la linea y pregunta "¿algo mas?"', () => {
        const r = step(toQty(), msg('3'));
        expect(r.state?.step).toBe('more');
        expect(r.state?.items).toHaveLength(1);
        expect(r.state?.items[0]).toMatchObject({ product_key: 'k2', quantity: 3, sale_unit: 'caja', price: 12 });
        expect(r.replies[0]).toContain('3 cajas');
        expect(r.replies[0]).toMatch(/¿algo más\?/i);
    });
    it('unidad singular para 1 ("1 caja")', () => {
        const r = step(toQty(), msg('1'));
        expect(r.replies[0]).toContain('1 caja');
        expect(r.replies[0]).not.toContain('1 cajas');
    });
    it('unidad NULL cae a unidad ("1 bolsa" cuando el tenant default es bolsa viene resuelto en sale_unit)', () => {
        let s = step(start(ctxE1), msg('x')).state!;
        s = step(s, { type: 'search_result', options: [opt(1, { sale_unit: 'bolsa' })] }).state!;
        s = step(s, msg('1')).state!;
        const r = step(s, msg('1'));
        expect(r.replies[0]).toContain('1 bolsa');
    });
    it('stock insuficiente (disponible 3, pide 5): pide alternativas, no agrega nada', () => {
        let s = start(ctxE1);
        s = step(s, msg('aguacate')).state!;
        s = step(s, { type: 'search_result', options: [opt(1, { available: 3 })] }).state!;
        s = step(s, msg('1')).state!;
        const r = step(s, msg('5'));
        expect(r.effects).toEqual([{ type: 'alternatives', productKey: 'k1' }]);
        expect(r.state?.items).toEqual([]);
        const alts = step(r.state, { type: 'alternatives_result', options: [opt(7), opt(8)] });
        expect(alts.replies[0]).toMatch(/Solo hay 3 cajas/);
        expect(alts.state?.step).toBe('pick');
        expect(alts.state?.options?.map((o) => o.product_key)).toEqual(['k1', 'k7', 'k8']);
        expect(alts.state?.options?.[0].available).toBe(3);
        expect(alts.state?.items).toEqual([]);
    });
    it('stock insuficiente sin alternativas: ofrece solo el mismo producto con tope', () => {
        let s = step(start(ctxE1), msg('a')).state!;
        s = step(s, { type: 'search_result', options: [opt(1, { available: 2 })] }).state!;
        s = step(s, msg('1')).state!;
        const r = step(step(s, msg('9')).state, { type: 'alternatives_result', options: [] });
        expect(r.state?.options).toHaveLength(1);
        expect(r.replies[0]).toMatch(/Solo hay 2/);
    });
    it('"Algo mas": SI -> nueva busqueda; NO -> resumen; texto -> busqueda directa', () => {
        const yes = step(toMore(), msg('sí'));
        expect(yes.state?.step).toBe('search');
        expect(yes.effects).toEqual([]);
        expect(yes.replies[0]).toMatch(/producto/i);
        const no = step(toMore(), msg('no'));
        expect(no.state?.step).toBe('summary');
        expect(no.replies[0]).toContain('CONFIRMAR');
        const txt = step(toMore(), msg('mango'));
        expect(txt.effects).toEqual([{ type: 'search', query: 'mango' }]);
        expect(txt.state?.step).toBe('search');
    });
    it('mismo producto dos veces: fusiona la linea', () => {
        let s = toMore();
        s = step(s, msg('si')).state!;
        s = step(s, msg('aguacate')).state!;
        s = step(s, { type: 'search_result', options: options5 }).state!;
        s = step(s, msg('2')).state!;
        s = step(s, msg('4')).state!;
        expect(s.items).toHaveLength(1);
        expect(s.items[0].quantity).toBe(7);
    });
    it(`maximo ${MAX_CART_LINES} lineas: avisa y pasa al resumen`, () => {
        let s = toMore();
        s = { ...s, items: Array.from({ length: MAX_CART_LINES }, (_, i) => ({ ...s.items[0], product_key: `p${i}` })) };
        s = step(s, msg('si')).state!;
        s = step(s, msg('aguacate')).state!;
        s = step(s, { type: 'search_result', options: options5 }).state!;
        s = step(s, msg('1')).state!;
        const r = step(s, msg('1'));
        expect(r.state?.items).toHaveLength(MAX_CART_LINES);
        expect(r.state?.step).toBe('summary');
        expect(r.replies.join(' ')).toMatch(/máximo/i);
    });
});

describe('resumen y confirmacion (E1)', () => {
    it('resumen con lineas, unidad, precios aprox. y total aproximado', () => {
        const r = step(toMore(), msg('no'));
        expect(r.replies[0]).toContain('3 cajas');
        expect(r.replies[0]).toContain('aprox.');
        expect(r.replies[0]).toMatch(/Total aproximado/);
        expect(r.replies[0]).toContain('$36.00');
        for (const k of ['CONFIRMAR', 'REINICIAR', 'SALIR']) expect(r.replies[0]).toContain(k);
    });
    it('CONFIRMAR en resumen (E1) pide nombre; sin crear pedido', () => {
        const r = step(toSummary(), msg('confirmar'));
        expect(r.state?.step).toBe('ask_name');
        expect(r.effects).toEqual([]);
    });
    it('nombre vacio / 1 caracter re-pregunta; 2..120 se acepta y pide direccion', () => {
        const s = step(toSummary(), msg('confirmar')).state!;
        for (const t of ['', '   ', 'A', 'x'.repeat(121)]) {
            const r = step(s, msg(t));
            expect(r.state?.step).toBe('ask_name');
            expect(r.replies[0]).toMatch(/nombre/i);
        }
        const ok = step(s, msg('  Juan Pérez '));
        expect(ok.state).toMatchObject({ step: 'ask_address', name: 'Juan Pérez' });
    });
    it('direccion 5..300; luego resumen final y NO hay pedido hasta el 2do CONFIRMAR', () => {
        let s = step(toSummary(), msg('confirmar')).state!;
        s = step(s, msg('Juan')).state!;
        for (const t of ['', 'abc', 'x'.repeat(301)]) {
            const r = step(s, msg(t));
            expect(r.state?.step).toBe('ask_address');
            expect(r.effects).toEqual([]);
        }
        const r = step(s, msg('Col. Escalón, calle 5, casa 10'));
        expect(r.state?.step).toBe('final');
        expect(r.state?.address).toBe('Col. Escalón, calle 5, casa 10');
        expect(r.effects).toEqual([]);
        expect(r.replies[0]).toContain('Juan');
        expect(r.replies[0]).toContain('Col. Escalón, calle 5, casa 10');
        expect(r.replies[0]).toContain('CONFIRMAR');
    });
    it('CONFIRMAR final emite place_order con items, nombre y direccion', () => {
        let s = step(toSummary(), msg('confirmar')).state!;
        s = step(s, msg('Juan Pérez')).state!;
        s = step(s, msg('Col. Escalón 123')).state!;
        const r = step(s, msg('Confirmar', 'w9'));
        expect(r.effects).toHaveLength(1);
        expect(r.effects[0]).toMatchObject({ type: 'place_order', fid: FID, name: 'Juan Pérez', address: 'Col. Escalón 123' });
        const eff = r.effects[0] as { items: Array<{ product_key: string; quantity: number }> };
        expect(eff.items).toEqual([expect.objectContaining({ product_key: 'k2', quantity: 3 })]);
    });
    it('CONFIRMAR fuera de summary/final re-pregunta el paso actual', () => {
        const r = step(toQty(), msg('confirmar'));
        expect(r.state?.step).toBe('qty');
        expect(r.effects).toEqual([]);
        expect(r.replies[0]).toMatch(/cantidad|cajas/i);
    });
    it('texto no reconocido en summary re-pregunta sin cambiar estado', () => {
        const s = toSummary();
        const r = step(s, msg('blah'));
        expect(r.state?.step).toBe('summary');
        expect(r.replies[0]).toContain('CONFIRMAR');
        expect(r.state?.items).toEqual(s.items);
    });
});

describe('E2 cliente conocido: direccion guardada', () => {
    const ctxNoAddr: BotContext = { ...ctxE2, customer: { ...ctxE2.customer!, address: null } };
    it('CONFIRMAR en resumen pregunta 1 (usar guardada) / 2 (otra); no pide nombre', () => {
        const r = step(toSummary(ctxE2), msg('confirmar'));
        expect(r.state?.step).toBe('confirm_address');
        expect(r.replies[0]).toContain('Col. Escalón #5');
        expect(r.replies[0]).not.toMatch(/nombre/i);
    });
    it('"1" usa la guardada y va al resumen final; luego CONFIRMAR crea con esa direccion', () => {
        let s = step(toSummary(ctxE2), msg('confirmar')).state!;
        const r = step(s, msg('1'));
        expect(r.state).toMatchObject({ step: 'final', address: 'Col. Escalón #5' });
        expect(r.replies[0]).toContain('Ana');
        const c = step(r.state, msg('confirmar'));
        expect(c.effects[0]).toMatchObject({ type: 'place_order', name: 'Ana Pérez', address: 'Col. Escalón #5' });
    });
    it('"2" pide otra direccion; la nueva va solo al pedido', () => {
        let s = step(toSummary(ctxE2), msg('confirmar')).state!;
        s = step(s, msg('2')).state!;
        expect(s.step).toBe('ask_address');
        const r = step(s, msg('Otra dirección 456'));
        expect(r.state).toMatchObject({ step: 'final', address: 'Otra dirección 456' });
    });
    it('respuesta distinta de 1/2 re-pregunta', () => {
        const s = step(toSummary(ctxE2), msg('confirmar')).state!;
        const r = step(s, msg('quizas'));
        expect(r.state?.step).toBe('confirm_address');
    });
    it.each([['N/A'], ['x'.repeat(301)], ['   ab  ']])('direccion guardada invalida (%s) -> pregunta la direccion directo', (bad) => {
        const ctx: BotContext = { ...ctxE2, customer: { ...ctxE2.customer!, address: bad } };
        const s = toSummary(ctx);
        expect(s.savedAddress).toBeUndefined();
        const r = step(s, msg('confirmar'));
        expect(r.state?.step).toBe('ask_address');
        expect(r.replies[0]).not.toMatch(/de siempre|guardada/);
    });
    it('direccion guardada de 5 y 300 caracteres si se ofrece', () => {
        for (const addr of ['12345', 'x'.repeat(300)]) {
            const ctx: BotContext = { ...ctxE2, customer: { ...ctxE2.customer!, address: addr } };
            expect(step(toSummary(ctx), msg('confirmar')).state?.step).toBe('confirm_address');
        }
    });
    it('sin direccion guardada pregunta la direccion directamente', () => {
        const r = step(toSummary(ctxNoAddr), msg('confirmar'));
        expect(r.state?.step).toBe('ask_address');
    });
});

describe('palabras clave dentro del flujo', () => {
    it('SALIR descarta todo: estado null, sin efectos (ni cliente ni pedido ni consentimiento)', () => {
        const r = step(toMore(), msg('salir'));
        expect(r.state).toBeNull();
        expect(r.effects).toEqual([]);
        expect(r.replies[0]).toMatch(/descart/i);
    });
    it('REINICIAR limpia items y vuelve al saludo/busqueda (E1 y E2)', () => {
        const r1 = step(toSummary(), msg('reiniciar'));
        expect(r1.state).toMatchObject({ step: 'search', items: [] });
        expect(r1.replies[0]).toMatch(/producto/i);
        const r2 = step(toSummary(ctxE2), msg('REINICIAR'));
        expect(r2.state).toMatchObject({ step: 'search', items: [], known: true });
        expect(r2.replies[0]).toContain('Ana');
    });
    it('REINICIAR tambien limpia nombre/direccion capturados', () => {
        let s = step(toSummary(), msg('confirmar')).state!;
        s = step(s, msg('Juan')).state!;
        const r = step(s, msg('reiniciar'));
        expect(r.state?.name).toBeUndefined();
        expect(r.state?.address).toBeUndefined();
    });
});

describe('resultado del pedido y errores', () => {
    function toFinal(ctx: BotContext = ctxE1): FlowState {
        let s = step(toSummary(ctx), msg('confirmar')).state!;
        if (!ctx.customer) {
            s = step(s, msg('Juan Pérez')).state!;
            s = step(s, msg('Col. Escalón 123')).state!;
        } else {
            s = step(s, msg('1')).state!;
        }
        return s;
    }
    const created = { result: 'created' as const, order_id: 'o1', order_number: '123', total: 36, customer_id: 'c9' };

    it('created: responde con el numero y pregunta (a) si utility NULL', () => {
        const r = step(toFinal(), { type: 'order_result', result: created });
        expect(r.replies[0]).toContain('N.º 123');
        expect(r.replies).toHaveLength(2);
        expect(r.state?.step).toBe('ask_updates');
        expect(r.state?.order).toEqual({ id: 'o1', number: '123' });
    });
    it('existing (replay de CONFIRMAR): mismo mensaje', () => {
        const a = step(toFinal(), { type: 'order_result', result: created });
        const b = step(toFinal(), { type: 'order_result', result: { ...created, result: 'existing' } });
        expect(b.replies).toEqual(a.replies);
    });
    it('sin preguntas pendientes el flujo termina (estado null)', () => {
        const r = step(toFinal(ctxE2), { type: 'order_result', result: created });
        expect(r.state).toBeNull();
        expect(r.replies).toHaveLength(1);
    });
    it('utility respondida pero marketing NULL: salta directo a (b)', () => {
        const r = step(toFinal({ ...ctxE2, marketing: null }), { type: 'order_result', result: created });
        expect(r.state?.step).toBe('ask_reminders');
    });
    it('SW001: "No alcanza <name>" y vuelve al resumen con los items intactos', () => {
        const s = toFinal();
        const r = step(s, { type: 'order_error', code: 'SW001', itemName: 'Aguacate 2' });
        expect(r.replies[0]).toContain('No alcanza Aguacate 2');
        expect(r.state?.step).toBe('summary');
        expect(r.state?.items).toEqual(s.items);
    });
    it('SW001 sin nombre usa texto generico', () => {
        const r = step(toFinal(), { type: 'order_error', code: 'SW001' });
        expect(r.replies[0]).toMatch(/No alcanza/);
        expect(r.state?.step).toBe('summary');
    });
    it('SG003: re-pregunta la direccion con pista 5..300 y queda en ask_address (items intactos)', () => {
        const s = toFinal();
        const r = step(s, { type: 'order_error', code: 'SG003' });
        expect(r.state?.step).toBe('ask_address');
        expect(r.state?.items).toEqual(s.items);
        expect(r.replies).toHaveLength(1);
        expect(r.replies[0]).toMatch(/5 y 300/);
    });
    it('SG002: sin telefono -> mensaje claro y flujo cerrado', () => {
        const r = step(toFinal(), { type: 'order_error', code: 'SG002' });
        expect(r.state).toBeNull();
        expect(r.replies[0]).toMatch(/número de teléfono/);
    });
    it.each(['SG004', 'SG005', 'SW008'] as const)('%s: disculpa fija y flujo cerrado', (code) => {
        const r = step(toFinal(), { type: 'order_error', code });
        expect(r.state).toBeNull();
        expect(r.replies).toHaveLength(1);
        expect(r.replies[0]).toMatch(/disculp|lo sentimos|no pudimos/i);
    });
});

describe('preguntas de consentimiento (a) y (b)', () => {
    const created = { result: 'created' as const, order_id: 'o1', order_number: '55', total: 10, customer_id: 'c9' };
    function toAskUpdates(ctx = ctxE1): FlowState {
        let s = step(toSummary(ctx), msg('confirmar')).state!;
        if (!ctx.customer) {
            s = step(s, msg('Juan Pérez')).state!;
            s = step(s, msg('Col. Escalón 123')).state!;
        } else {
            s = step(s, msg('1')).state!;
        }
        return step(s, { type: 'order_result', result: created }).state!;
    }

    it('(a) SI -> utility opted_in, confirma y pasa a (b)', () => {
        const r = step(toAskUpdates(), msg('SI'));
        expect(r.effects).toEqual([{ type: 'record_consent', category: 'utility', status: 'opted_in' }]);
        expect(r.state?.step).toBe('ask_reminders');
        expect(r.replies).toHaveLength(2);
    });
    it('(a) NO -> utility minimal (no opted_out)', () => {
        const r = step(toAskUpdates(), msg('no'));
        expect(r.effects).toEqual([{ type: 'record_consent', category: 'utility', status: 'minimal' }]);
        expect(r.state?.step).toBe('ask_reminders');
    });
    it('(b) SI -> marketing opted_in y fin; NO -> marketing opted_out y fin', () => {
        const s = step(toAskUpdates(), msg('si')).state!;
        const yes = step(s, msg('Sí'));
        expect(yes.effects).toEqual([{ type: 'record_consent', category: 'marketing', status: 'opted_in' }]);
        expect(yes.state).toBeNull();
        const no = step(s, msg('NO'));
        expect(no.effects).toEqual([{ type: 'record_consent', category: 'marketing', status: 'opted_out' }]);
        expect(no.state).toBeNull();
    });
    it('respuesta poco clara: re-pregunta una vez; la segunda vez queda sin responder y sigue', () => {
        const s = toAskUpdates();
        const a = step(s, msg('quizas'));
        expect(a.effects).toEqual([]);
        expect(a.state).toMatchObject({ step: 'ask_updates', retries: 1 });
        expect(a.replies).toHaveLength(1);
        const b = step(a.state, msg('no se'));
        expect(b.effects).toEqual([]);
        expect(b.state?.step).toBe('ask_reminders');
        expect(b.state?.retries).toBe(0);
    });
    it('sin (a) pendiente (utility ya respondida) arranca en (b); marketing ya respondida y (a) pendiente termina tras (a)', () => {
        const s = toAskUpdates({ ...ctxE2, utility: 'minimal', marketing: 'opted_out' });
        expect(s.step).toBe('ask_updates');
        const r = step(s, msg('si'));
        expect(r.state).toBeNull();
    });
    it('SALIR en pregunta de consentimiento cierra el flujo sin registrar', () => {
        const r = step(toAskUpdates(), msg('salir'));
        expect(r.state).toBeNull();
        expect(r.effects).toEqual([]);
    });
});
