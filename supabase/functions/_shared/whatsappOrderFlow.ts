/**
 * supabase/functions/_shared/whatsappOrderFlow.ts
 * Reducer PURO del flujo de pedidos por chat (2b, design "Steps"). No hace I/O: `reduce(state, event, now)` devuelve
 * el nuevo estado, los mensajes a responder y los EFECTOS que el runner debe ejecutar (busqueda, pedido, contexto,
 * consentimiento, consulta de pedido de tienda); el runner devuelve cada resultado como un evento.
 *
 *   search -> pick -> qty -> more -> summary -> (E1) ask_name -> ask_address | (E2) confirm_address -> final
 *          -> ask_updates -> ask_reminders -> (estado null = flujo cerrado)
 *
 * El texto de las respuestas vive en whatsappOrderFlowText.ts.
 */
import { classifyKeyword, type Intent } from './whatsappKeywords.ts';
import { parseStoreMessage, type StoreMessage } from './whatsappStoreMessage.ts';
import {
    TEXT, formatFinalSummary, formatOptions, formatSummary,
} from './whatsappOrderFlowText.ts';

export const FLOW_TTL_MS = 24 * 3600_000;
export const MAX_CART_LINES = 30;
export const MAX_QTY = 500;
const MAX_OPTIONS = 5;

export type Step =
    | 'search' | 'pick' | 'qty' | 'more' | 'summary' | 'ask_name' | 'ask_address' | 'confirm_address' | 'final' | 'ask_updates' | 'ask_reminders';

export interface ProductOption {
    product_key: string;
    name: string;
    caliber: string | null;
    quality: string | null;
    /** Unidad EFECTIVA (override del producto, default del tenant o 'unidad'). */
    sale_unit: string;
    price: number;
    available: number;
}

export interface CartItem {
    product_key: string;
    name: string;
    caliber: string | null;
    quality: string | null;
    sale_unit: string;
    price: number;
    quantity: number;
}

export type ConsentLevel = 'opted_in' | 'opted_out' | 'minimal';

/** Forma de `whatsapp_bot_context` (design SQL Interfaces). `utility`/`marketing` NULL = sin fila. */
export interface BotContext {
    customer: { id: string; name: string; address: string | null; status: string } | null;
    wa_id: string | null;
    utility: ConsentLevel | string | null;
    marketing: ConsentLevel | string | null;
    /**
     * Opcional: `true` si mas de un cliente comparte el telefono. NO esta en el contrato del design (el SQL puede no
     * enviarlo); si llega, el bot queda en silencio y no escribe estado (task 9.4).
     */
    ambiguous?: boolean;
}

export interface PlaceOrderResult {
    result: 'created' | 'existing';
    order_id: string;
    order_number: string;
    total: number;
    customer_id: string;
}

export interface FlowState {
    v: 1;
    fid: string;
    step: Step;
    updated_at: string;
    known: boolean;
    customerName?: string;
    savedAddress?: string;
    items: CartItem[];
    options?: ProductOption[];
    selected?: ProductOption;
    name?: string;
    address?: string;
    order?: { id: string; number: string };
    askUtility: boolean;
    askMarketing: boolean;
    retries: number;
    /** Solo mientras se resuelve el arranque (contexto / consulta de pedido de tienda); nunca se persiste. */
    boot?: { store: StoreMessage };
}

export type FlowEvent =
    | { type: 'message'; text: string; wamid: string; fid: string }
    | { type: 'context_result'; ctx: BotContext }
    | { type: 'store_order_result'; found: boolean; orderNumber?: string }
    | { type: 'search_result'; options: ProductOption[] }
    | { type: 'alternatives_result'; options: ProductOption[] }
    | { type: 'order_result'; result: PlaceOrderResult }
    | { type: 'order_error'; code: 'SW001' | 'SG002' | 'SG003' | 'SG004' | 'SG005' | 'SW008'; itemName?: string };

export type Effect =
    | { type: 'context' }
    | { type: 'lookup_store_order'; number: string }
    | { type: 'search'; query: string }
    | { type: 'alternatives'; productKey: string }
    | { type: 'place_order'; fid: string; items: CartItem[]; name: string; address: string }
    | { type: 'record_consent'; category: 'utility' | 'marketing'; status: ConsentLevel };

export interface ReduceResult {
    state: FlowState | null;
    replies: string[];
    effects: Effect[];
}

export function isExpired(s: Pick<FlowState, 'updated_at'>, now: Date): boolean {
    const t = Date.parse(s.updated_at);
    return Number.isNaN(t) || now.getTime() - t > FLOW_TTL_MS;
}

const done = (state: FlowState | null, replies: string[] = [], effects: Effect[] = []): ReduceResult => ({ state, replies, effects });
const touch = (s: FlowState, now: Date, patch: Partial<FlowState> = {}): FlowState => ({ ...s, ...patch, updated_at: now.toISOString() });

function withoutBoot(s: FlowState): FlowState {
    const copy = { ...s };
    delete copy.boot;
    return copy;
}

const greeting = (s: FlowState): string => (s.known && s.customerName ? TEXT.greetingKnown(s.customerName) : TEXT.greetingNew);

function reprompt(s: FlowState): string {
    switch (s.step) {
        case 'search': return TEXT.searchPrompt;
        case 'pick': return formatOptions(s.options ?? []);
        case 'qty': return s.selected ? TEXT.askQty(s.selected) : TEXT.searchPrompt;
        case 'more': return TEXT.askMore;
        case 'summary': return formatSummary(s.items);
        case 'ask_name': return TEXT.askName;
        case 'ask_address': return TEXT.askAddress;
        case 'confirm_address': return TEXT.confirmAddress(s.savedAddress ?? '');
        case 'final': return formatFinalSummary(s.items, s.name ?? s.customerName ?? '', s.address ?? '');
        case 'ask_updates': return TEXT.askUpdates;
        case 'ask_reminders': return TEXT.askReminders;
    }
}

/** Siguiente pregunta de consentimiento pendiente, o fin del flujo (estado null). */
function advanceConsent(s: FlowState, replies: string[], now: Date): ReduceResult {
    if (s.askUtility) return done(touch(s, now, { step: 'ask_updates', retries: 0 }), [...replies, TEXT.askUpdates]);
    if (s.askMarketing) return done(touch(s, now, { step: 'ask_reminders', retries: 0 }), [...replies, TEXT.askReminders]);
    return done(null, replies);
}

function begin(e: Extract<FlowEvent, { type: 'message' }>, now: Date): ReduceResult {
    const s: FlowState = {
        v: 1, fid: e.fid, step: 'search', updated_at: now.toISOString(), known: false, items: [],
        askUtility: false, askMarketing: false, retries: 0, boot: { store: parseStoreMessage(e.text) },
    };
    return done(s, [], [{ type: 'context' }]);
}

function onContext(s: FlowState, ctx: BotContext, now: Date): ReduceResult {
    if (ctx.ambiguous === true) return done(null);
    const address = ctx.customer?.address?.trim();
    const base = touch(s, now, {
        known: ctx.customer !== null,
        customerName: ctx.customer?.name,
        // Solo se ofrece la direccion guardada si el SQL la va a aceptar (5..300); si no, se pregunta directo.
        savedAddress: address && address.length >= 5 && address.length <= 300 ? address : undefined,
        askUtility: ctx.utility !== 'opted_in' && ctx.utility !== 'opted_out',
        askMarketing: ctx.marketing !== 'opted_in' && ctx.marketing !== 'opted_out',
    });
    const store = s.boot?.store ?? null;
    if (store?.kind === 'order') return done(base, [], [{ type: 'lookup_store_order', number: store.number }]);
    const clean = withoutBoot(base);
    if (store?.kind === 'store_no_number') return done(clean, [TEXT.storeNoNumber, greeting(clean)]);
    return done(clean, [greeting(clean)]);
}

function onStoreOrder(s: FlowState, e: Extract<FlowEvent, { type: 'store_order_result' }>, now: Date): ReduceResult {
    const clean = withoutBoot(touch(s, now));
    if (e.found && e.orderNumber) return advanceConsent(clean, [TEXT.storeOrderReceived(e.orderNumber)], now);
    return done(clean, [TEXT.storeNotFound, greeting(clean)]);
}

function onConsent(s: FlowState, intent: Intent, now: Date): ReduceResult {
    const isUpdates = s.step === 'ask_updates';
    if (intent === 'exit') return done(null, [TEXT.consentSkipped]);
    if (intent === 'opt_in_yes' || intent === 'no') {
        const yes = intent === 'opt_in_yes';
        if (isUpdates) {
            // (a) SI = todos los avisos; NO = nivel minimo (nunca opted_out).
            const next = advanceConsent({ ...s, askUtility: false }, [yes ? TEXT.updatesYes : TEXT.updatesNo], now);
            return withEffect(next, { type: 'record_consent', category: 'utility', status: yes ? 'opted_in' : 'minimal' });
        }
        // (b) SI = opt-in de marketing; NO = nunca.
        return done(
            null,
            [yes ? TEXT.remindersYes : TEXT.remindersNo],
            [{ type: 'record_consent', category: 'marketing', status: yes ? 'opted_in' : 'opted_out' }],
        );
    }
    // Respuesta poco clara: una re-pregunta; la segunda vez queda sin responder.
    if (s.retries < 1) return done(touch(s, now, { retries: s.retries + 1 }), [`${TEXT.consentRetry}\n\n${reprompt(s)}`]);
    if (isUpdates) return advanceConsent({ ...s, askUtility: false }, [], now);
    return done(null);
}

function withEffect(r: ReduceResult, effect: Effect): ReduceResult {
    return { ...r, effects: [effect, ...r.effects] };
}

function onConfirm(s: FlowState, now: Date): ReduceResult {
    if (s.step === 'summary') {
        if (!s.known) return done(touch(s, now, { step: 'ask_name' }), [TEXT.askName]);
        if (s.savedAddress) return done(touch(s, now, { step: 'confirm_address' }), [TEXT.confirmAddress(s.savedAddress)]);
        return done(touch(s, now, { step: 'ask_address' }), [TEXT.askAddress]);
    }
    if (s.step === 'final') {
        const effect: Effect = { type: 'place_order', fid: s.fid, items: s.items, name: s.name ?? s.customerName ?? '', address: s.address ?? '' };
        return done(touch(s, now), [], [effect]);
    }
    return done(touch(s, now), [reprompt(s)]);
}

const isInteger = (t: string): boolean => /^\d{1,9}$/.test(t);

function onQty(s: FlowState, text: string, now: Date): ReduceResult {
    const sel = s.selected;
    if (!sel) return done(touch(s, now, { step: 'search' }), [TEXT.searchPrompt]);
    if (!isInteger(text) || Number(text) < 1 || Number(text) > MAX_QTY) return done(touch(s, now), [TEXT.qtyInvalid(sel)]);
    const qty = Number(text);
    const existing = s.items.find((i) => i.product_key === sel.product_key);
    if ((existing?.quantity ?? 0) + qty > sel.available) {
        return done(touch(s, now), [], [{ type: 'alternatives', productKey: sel.product_key }]);
    }
    if (!existing && s.items.length >= MAX_CART_LINES) {
        return done(touch(s, now, { step: 'summary', selected: undefined, options: undefined }), [
            `${TEXT.cartFull(MAX_CART_LINES)}\n\n${formatSummary(s.items)}`,
        ]);
    }
    const line: CartItem = {
        product_key: sel.product_key, name: sel.name, caliber: sel.caliber, quality: sel.quality, sale_unit: sel.sale_unit, price: sel.price, quantity: qty,
    };
    const items = existing
        ? s.items.map((i) => (i.product_key === sel.product_key ? { ...i, quantity: i.quantity + qty } : i))
        : [...s.items, line];
    return done(touch(s, now, { step: 'more', items, selected: undefined, options: undefined }), [`${TEXT.added(line)}\n\n${TEXT.askMore}`]);
}

function onMessage(s: FlowState, e: Extract<FlowEvent, { type: 'message' }>, now: Date): ReduceResult {
    const text = (e.text ?? '').trim();
    const intent = classifyKeyword(text);
    if (s.step === 'ask_updates' || s.step === 'ask_reminders') return onConsent(s, intent, now);

    if (intent === 'exit') return done(null, [TEXT.exited]);
    if (intent === 'restart') {
        return done(
            touch(s, now, { step: 'search', items: [], options: undefined, selected: undefined, name: undefined, address: undefined, retries: 0 }),
            [greeting(s)],
        );
    }
    if (intent === 'confirm') return onConfirm(s, now);

    const keywordYesNo = intent === 'opt_in_yes' || intent === 'no';
    switch (s.step) {
        case 'search':
            if (text === '' || keywordYesNo) return done(touch(s, now), [reprompt(s)]);
            return done(touch(s, now), [], [{ type: 'search', query: text }]);
        case 'pick': {
            const options = s.options ?? [];
            if (isInteger(text)) {
                const n = Number(text);
                if (n >= 1 && n <= options.length) {
                    const selected = options[n - 1];
                    return done(touch(s, now, { step: 'qty', selected }), [TEXT.askQty(selected)]);
                }
                return done(touch(s, now), [`${TEXT.invalidOption}\n\n${formatOptions(options)}`]);
            }
            if (text === '' || keywordYesNo) return done(touch(s, now), [reprompt(s)]);
            return done(touch(s, now), [], [{ type: 'search', query: text }]);
        }
        case 'qty':
            return onQty(s, text, now);
        case 'more':
            if (intent === 'opt_in_yes') return done(touch(s, now, { step: 'search' }), [TEXT.searchPrompt]);
            if (intent === 'no') return done(touch(s, now, { step: 'summary' }), [formatSummary(s.items)]);
            if (text === '') return done(touch(s, now), [TEXT.askMore]);
            return done(touch(s, now, { step: 'search' }), [], [{ type: 'search', query: text }]);
        case 'ask_name':
            if (text.length >= 2 && text.length <= 120) return done(touch(s, now, { step: 'ask_address', name: text }), [TEXT.askAddress]);
            return done(touch(s, now), [TEXT.nameInvalid]);
        case 'ask_address': {
            if (text.length < 5 || text.length > 300) return done(touch(s, now), [TEXT.addressInvalid]);
            const next = touch(s, now, { step: 'final', address: text });
            return done(next, [formatFinalSummary(next.items, next.name ?? next.customerName ?? '', text)]);
        }
        case 'confirm_address':
            if (text === '1' && s.savedAddress) {
                const next = touch(s, now, { step: 'final', address: s.savedAddress });
                return done(next, [formatFinalSummary(next.items, next.name ?? next.customerName ?? '', s.savedAddress)]);
            }
            if (text === '2') return done(touch(s, now, { step: 'ask_address' }), [TEXT.askAddress]);
            return done(touch(s, now), [TEXT.confirmAddressInvalid]);
        case 'summary':
        case 'final':
        default:
            return done(touch(s, now), [reprompt(s)]);
    }
}

export function reduce(s: FlowState | null, e: FlowEvent, now: Date): ReduceResult {
    if (e.type === 'message') {
        if (!s || isExpired(s, now)) return begin(e, now);
        return onMessage(s, e, now);
    }
    if (!s) return done(null);
    switch (e.type) {
        case 'context_result':
            return onContext(s, e.ctx, now);
        case 'store_order_result':
            return onStoreOrder(s, e, now);
        case 'search_result': {
            if (e.options.length === 0) return done(touch(s, now), [TEXT.noMatch]);
            const options = e.options.slice(0, MAX_OPTIONS);
            return done(touch(s, now, { step: 'pick', options, selected: undefined }), [formatOptions(options)]);
        }
        case 'alternatives_result': {
            const sel = s.selected;
            if (!sel) return done(touch(s, now));
            const options = [sel, ...e.options.filter((o) => o.product_key !== sel.product_key)].slice(0, MAX_OPTIONS);
            return done(touch(s, now, { step: 'pick', options, selected: undefined }), [
                `${TEXT.shortage(sel, sel.available)}\n\n${formatOptions(options)}`,
            ]);
        }
        case 'order_result': {
            const next = touch(s, now, { order: { id: e.result.order_id, number: String(e.result.order_number) }, items: [], options: undefined, selected: undefined });
            return advanceConsent(next, [TEXT.orderReceived(String(e.result.order_number))], now);
        }
        case 'order_error':
            if (e.code === 'SG003') return done(touch(s, now, { step: 'ask_address', address: undefined }), [TEXT.addressRejected]);
            if (e.code === 'SG002') return done(null, [TEXT.noPhone]);
            if (e.code === 'SW001') return done(touch(s, now, { step: 'summary' }), [`${TEXT.outOfStock(e.itemName)}\n\n${formatSummary(s.items)}`]);
            return done(null, [TEXT.apology]);
    }
}
