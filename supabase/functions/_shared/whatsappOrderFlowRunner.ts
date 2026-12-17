/**
 * supabase/functions/_shared/whatsappOrderFlowRunner.ts
 * Runner del flujo de pedidos (2b, design D2/D3/D4). Alimenta el reducer puro con el mensaje, ejecuta los efectos
 * que pide via `deps.rpc` (<= 3 ciclos efecto->evento), guarda el flujo con CAS (`whatsapp_bot_save_flow`) y recien
 * entonces encola las respuestas (dedupe `bot_reply:<wamid>:<i>`):
 *
 *     efectos (idempotentes) -> CAS save -> encolar respuestas
 *
 * Un CAS perdido solo repite efectos idempotentes (busquedas; `place_order` es idempotente por `flow.fid`). Conflicto:
 * recarga con `whatsapp_bot_get_state`, reejecuta el mensaje UNA vez y si vuelve a perder descarta + WARN.
 * Un mapa en memoria `conv -> {flow, rev}` evita que dos mensajes seguidos del mismo contacto en un lote bifurquen.
 * Nunca lanza: ante un fallo de RPC responde un mensaje generico y deja el flujo intacto. Logs sin PII.
 */
import type { LogEntry } from './guestOrder.ts';
import { logEvent } from './whatsappLog.ts';
import { OrderApiError, createOrderApi, type OrderApi } from './whatsappOrderApi.ts';
import {
    reduce, type Effect, type FlowEvent, type FlowState,
} from './whatsappOrderFlow.ts';
import { TEXT } from './whatsappOrderFlowText.ts';
import { buildDedupeKey, enqueueOutbound } from './whatsappOutbox.ts';

export const MAX_EFFECT_CYCLES = 3;
const ACTION = 'whatsapp-bot';

export interface FlowRow {
    wamid: string;
    wa_id: string | null;
    user_id: string | null;
    body: string | null;
    conversation_id: string;
    customer_id: string | null;
    conversation_state: Record<string, unknown> | null;
}

export interface FlowRunnerDeps {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { code?: string; message?: string } | null }>;
    now: () => Date;
    log: (entry: LogEntry) => void;
    /** UUID para un flujo nuevo (por defecto crypto.randomUUID). */
    newId?: () => string;
}

export type FlowCache = Map<string, { flow: FlowState | null; rev: number }>;

interface Snapshot {
    flow: FlowState | null;
    rev: number;
}

interface Outcome {
    state: FlowState | null;
    replies: string[];
    customerId: string | null;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function parseFlow(raw: unknown): FlowState | null {
    if (!isRecord(raw) || raw.v !== 1 || typeof raw.fid !== 'string' || typeof raw.step !== 'string' || !Array.isArray(raw.items)) return null;
    if (typeof raw.updated_at !== 'string') return null;
    return raw as unknown as FlowState;
}

function toRev(v: unknown): number {
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

function errName(e: unknown): string {
    return e instanceof Error ? e.name : 'unknown';
}

function withoutBoot(s: FlowState | null): FlowState | null {
    if (!s) return null;
    const copy = { ...s };
    delete copy.boot;
    return copy;
}

async function simulate(deps: FlowRunnerDeps, api: OrderApi, tenantId: string, row: FlowRow, snap: Snapshot): Promise<Outcome> {
    let state = snap.flow;
    const replies: string[] = [];
    let customerId = row.customer_id;
    let event: FlowEvent | null = {
        type: 'message', text: row.body ?? '', wamid: row.wamid, fid: deps.newId ? deps.newId() : crypto.randomUUID(),
    };

    async function execute(eff: Effect): Promise<FlowEvent | null> {
        switch (eff.type) {
            case 'context': {
                const ctx = await api.getContext(tenantId, row.conversation_id);
                customerId = customerId ?? ctx.customer?.id ?? null;
                return { type: 'context_result', ctx };
            }
            case 'lookup_store_order': {
                const r = await api.findStoreOrder(tenantId, row.conversation_id, eff.number);
                return { type: 'store_order_result', found: r.found, orderNumber: r.orderNumber };
            }
            case 'search':
                return { type: 'search_result', options: await api.searchProducts(tenantId, eff.query) };
            case 'alternatives':
                return { type: 'alternatives_result', options: await api.alternatives(tenantId, eff.productKey) };
            case 'place_order':
                try {
                    const result = await api.placeOrder({
                        tenantId, conversationId: row.conversation_id, flowId: eff.fid, items: eff.items, name: eff.name, address: eff.address,
                    });
                    customerId = result.customer_id || customerId;
                    return { type: 'order_result', result };
                } catch (e) {
                    if (e instanceof OrderApiError && e.code !== 'other') return { type: 'order_error', code: e.code, itemName: e.itemName };
                    throw e;
                }
            case 'record_consent': {
                if (!customerId && eff.status === 'minimal') {
                    // El CHECK SQL exige cliente para 'minimal'; sin cliente no hay donde registrarlo.
                    logEvent(deps.log, 'WARN', 'consentimiento minimal omitido: sin cliente', { action: ACTION, tenant_id: tenantId, wa_id: row.wa_id });
                    return null;
                }
                const { error } = await deps.rpc('whatsapp_record_consent', {
                    p_tenant_id: tenantId,
                    p_customer_id: customerId,
                    p_wa_id: row.wa_id,
                    p_category: eff.category,
                    p_status: eff.status,
                    p_wamid: row.wamid,
                    p_user_id: row.user_id,
                });
                if (error) throw new OrderApiError('other', error.code ?? null);
                return null;
            }
        }
    }

    for (let cycle = 0; event; cycle++) {
        const r = reduce(state, event, deps.now());
        state = r.state;
        replies.push(...r.replies);
        event = null;
        for (const eff of r.effects) {
            const next = await execute(eff);
            if (next) event = next;
        }
        if (event && cycle >= MAX_EFFECT_CYCLES) {
            logEvent(deps.log, 'WARN', 'flujo excedio los ciclos de efectos', { action: ACTION, tenant_id: tenantId, conversation_id: row.conversation_id });
            break;
        }
    }
    return { state: withoutBoot(state), replies, customerId };
}

async function sendReplies(deps: FlowRunnerDeps, tenantId: string, row: FlowRow, customerId: string | null, replies: string[]): Promise<number> {
    let enqueued = 0;
    for (let i = 0; i < replies.length; i++) {
        try {
            const r = await enqueueOutbound(deps, {
                tenantId,
                eventType: 'bot_reply',
                dedupeKey: buildDedupeKey('bot_reply', [row.wamid, String(i)]),
                toWaId: row.wa_id,
                toUserId: row.user_id,
                kind: 'text',
                payload: { body: replies[i] },
                customerId,
                category: 'service',
            });
            if (r.enqueued) enqueued++;
        } catch (e) {
            logEvent(deps.log, 'WARN', 'encolado de respuesta del bot fallo', { action: ACTION, tenant_id: tenantId, errorName: errName(e) });
        }
    }
    return enqueued;
}

async function genericReply(deps: FlowRunnerDeps, tenantId: string, row: FlowRow): Promise<number> {
    try {
        const r = await enqueueOutbound(deps, {
            tenantId,
            eventType: 'bot_error',
            dedupeKey: buildDedupeKey('bot_error', [row.wamid]),
            toWaId: row.wa_id,
            toUserId: row.user_id,
            kind: 'text',
            payload: { body: TEXT.generalError },
            customerId: row.customer_id,
            category: 'service',
        });
        return r.enqueued ? 1 : 0;
    } catch (e) {
        logEvent(deps.log, 'WARN', 'respuesta generica del bot fallo', { action: ACTION, tenant_id: tenantId, errorName: errName(e) });
        return 0;
    }
}

/**
 * Descarta el flujo de la conversacion (opt-out, D5 prioridad 1). Best effort: con CAS, un reintento tras recargar;
 * nunca lanza (el opt-out ya quedo registrado y no debe fallar por esto).
 */
export async function clearFlow(deps: FlowRunnerDeps, row: FlowRow, cache: FlowCache): Promise<void> {
    const api = createOrderApi(deps);
    const conv = row.conversation_id;
    let snap: Snapshot = cache.get(conv) ?? { flow: parseFlow(row.conversation_state?.flow), rev: toRev(row.conversation_state?.bot_rev) };
    if (snap.flow === null) return;
    try {
        for (let attempt = 1; attempt <= 2; attempt++) {
            if (await api.saveFlow(conv, snap.rev, null)) {
                cache.set(conv, { flow: null, rev: snap.rev + 1 });
                return;
            }
            const fresh = await api.getState(conv);
            snap = { flow: parseFlow(fresh.flow), rev: fresh.rev };
            if (snap.flow === null) {
                cache.set(conv, snap);
                return;
            }
        }
        logEvent(deps.log, 'WARN', 'no se pudo descartar el flujo (CAS)', { action: ACTION, conversation_id: conv });
    } catch (e) {
        logEvent(deps.log, 'WARN', 'descartar el flujo fallo', { action: ACTION, conversation_id: conv, errorName: errName(e) });
    }
}

/** Devuelve cuantas respuestas se encolaron. Nunca lanza. */
export async function runFlow(deps: FlowRunnerDeps, tenantId: string, row: FlowRow, cache: FlowCache): Promise<number> {
    const api = createOrderApi(deps);
    const conv = row.conversation_id;
    let snap: Snapshot = cache.get(conv) ?? {
        flow: parseFlow(row.conversation_state?.flow), rev: toRev(row.conversation_state?.bot_rev),
    };

    for (let attempt = 1; attempt <= 2; attempt++) {
        let out: Outcome;
        try {
            out = await simulate(deps, api, tenantId, row, snap);
        } catch (e) {
            // Fallo de un efecto: flujo intacto (sin save) y respuesta generica. Solo se loguea el sqlstate/nombre.
            logEvent(deps.log, 'WARN', 'efecto del flujo fallo', {
                action: ACTION, tenant_id: tenantId, conversation_id: conv, errorName: errName(e), sqlstate: e instanceof OrderApiError ? e.sqlstate : null,
            });
            return genericReply(deps, tenantId, row);
        }

        let saved: boolean;
        if (snap.flow === null && out.state === null) {
            saved = true; // nada que persistir
        } else {
            try {
                saved = await api.saveFlow(conv, snap.rev, out.state);
            } catch (e) {
                logEvent(deps.log, 'WARN', 'guardado del flujo fallo', { action: ACTION, tenant_id: tenantId, conversation_id: conv, errorName: errName(e) });
                return 0;
            }
        }
        if (saved) {
            if (!(snap.flow === null && out.state === null)) cache.set(conv, { flow: out.state, rev: snap.rev + 1 });
            return sendReplies(deps, tenantId, row, out.customerId, out.replies);
        }

        // Conflicto CAS: recarga y reintenta una vez.
        try {
            const fresh = await api.getState(conv);
            snap = { flow: parseFlow(fresh.flow), rev: fresh.rev };
            cache.set(conv, snap);
        } catch (e) {
            logEvent(deps.log, 'WARN', 'recarga del estado fallo', { action: ACTION, tenant_id: tenantId, conversation_id: conv, errorName: errName(e) });
            return 0;
        }
    }
    logEvent(deps.log, 'WARN', 'conflicto CAS persistente: mensaje descartado', { action: ACTION, tenant_id: tenantId, conversation_id: conv });
    return 0;
}
