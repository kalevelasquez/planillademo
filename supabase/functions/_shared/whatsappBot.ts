/**
 * supabase/functions/_shared/whatsappBot.ts
 * Despachador de entrada del bot (2a + 2b). Tras el ingest, reclama los mensajes de texto (at-most-once via
 * `whatsapp_bot_claim_inbound`) y por cada uno aplica la prioridad D5 (design 2b):
 *   (1) BAJA/STOP/PARAR/CANCELAR -> opt-out marketing+utility + confirmacion; ademas descarta el flujo activo.
 *   (2) pregunta de consentimiento pendiente (SI/NO) y (3) flujo activo (SALIR/REINICIAR/CONFIRMAR/paso) -> runner.
 *   (4) sin flujo: legado 2a (SI con `consent_prompt_at` < 24 h y cliente -> opt-in 2a, solo transicion);
 *       cualquier otro texto inicia un flujo nuevo (E3 `Pedido: N` se resuelve dentro del flujo).
 * 2b ELIMINA el prompt de consentimiento del primer contacto: el consentimiento se pregunta al final del pedido.
 * Dependencias inyectadas; logs sin cuerpo ni telefonos completos (whatsappLog).
 */
import type { LogEntry } from './guestOrder.ts';
import { classifyKeyword } from './whatsappKeywords.ts';
import { logEvent } from './whatsappLog.ts';
import { isExpired, type FlowState } from './whatsappOrderFlow.ts';
import { clearFlow, runFlow, type FlowCache } from './whatsappOrderFlowRunner.ts';
import { buildDedupeKey, enqueueOutbound, type EnqueueResult } from './whatsappOutbox.ts';

export const OPT_OUT_CONFIRM_TEXT =
    'Listo, no te enviaremos más avisos ni recordatorios por WhatsApp. Si cambiás de opinión, avisanos por aquí.';
export const OPT_IN_CONFIRM_TEXT = '¡Gracias! Te avisaremos por aquí. Escribí BAJA cuando quieras dejar de recibirlos.';

const PROMPT_ANSWER_WINDOW_MS = 24 * 3600_000;
const CATEGORIES = ['marketing', 'utility'] as const;
const ACTION = 'whatsapp-bot';

export interface ClaimedInboundRow {
    message_id: string;
    wamid: string;
    wa_id: string | null;
    user_id: string | null;
    body: string | null;
    conversation_id: string;
    customer_id: string | null;
    conversation_state: Record<string, unknown> | null;
    /** Ya no se usa en 2b (el prompt del primer contacto se elimino); el claim 2a lo sigue devolviendo. */
    has_consent_rows: boolean;
}

export interface WhatsAppBotDeps {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { code?: string; message?: string } | null }>;
    now: () => Date;
    log: (entry: LogEntry) => void;
    /** Best effort: dispara el sender para no esperar al cron. Los fallos se registran y se ignoran. */
    kickSender?: () => Promise<void>;
    /** UUID de un flujo nuevo (por defecto crypto.randomUUID); inyectable en tests. */
    newId?: () => string;
}

export interface InboundResult {
    claimed: number;
    enqueued: number;
}

function promptAgeMs(row: ClaimedInboundRow, now: Date): number | null {
    const raw = row.conversation_state?.consent_prompt_at;
    if (typeof raw !== 'string') return null;
    const t = Date.parse(raw);
    return Number.isNaN(t) ? null : now.getTime() - t;
}

async function recordAll(deps: WhatsAppBotDeps, tenantId: string, row: ClaimedInboundRow, status: 'opted_in' | 'opted_out'): Promise<void> {
    for (const category of CATEGORIES) {
        const { error } = await deps.rpc('whatsapp_record_consent', {
            p_tenant_id: tenantId,
            p_customer_id: row.customer_id,
            p_wa_id: row.wa_id,
            p_category: category,
            p_status: status,
            p_wamid: row.wamid,
            // BSUID del contacto: permite registrar la baja aunque no haya telefono ni cliente.
            p_user_id: row.user_id,
        });
        if (error) throw new Error(`whatsapp_record_consent failed (${error.code ?? 'unknown'})`);
    }
}

function reply(deps: WhatsAppBotDeps, tenantId: string, row: ClaimedInboundRow, eventType: string, text: string): Promise<EnqueueResult> {
    return enqueueOutbound(deps, {
        tenantId,
        eventType,
        dedupeKey: buildDedupeKey(eventType, [row.wamid]),
        toWaId: row.wa_id,
        toUserId: row.user_id,
        kind: 'text',
        payload: { body: text },
        customerId: row.customer_id,
        category: 'service',
    });
}

/** Flujo vigente (cache del lote o estado reclamado) y no vencido (24 h, D4). */
function hasActiveFlow(row: ClaimedInboundRow, cache: FlowCache, now: Date): boolean {
    const cached = cache.get(row.conversation_id);
    const raw = cached ? cached.flow : (row.conversation_state?.flow as FlowState | null | undefined);
    if (!raw || typeof raw !== 'object' || typeof raw.updated_at !== 'string') return false;
    return !isExpired(raw, now);
}

/** Devuelve true si encolo una respuesta. */
async function processRow(deps: WhatsAppBotDeps, tenantId: string, row: ClaimedInboundRow, cache: FlowCache): Promise<boolean> {
    const intent = classifyKeyword(row.body);

    // (1) Baja: la rama de opt-out atiende el mensaje y descarta el flujo.
    if (intent === 'opt_out') {
        await recordAll(deps, tenantId, row, 'opted_out');
        await clearFlow(deps, row, cache);
        return (await reply(deps, tenantId, row, 'consent_optout', OPT_OUT_CONFIRM_TEXT)).enqueued;
    }

    // (4, legado 2a) SI sin flujo: solo opt-in si el bot pregunto (prompt 2a) hace < 24 h y hay cliente.
    if (intent === 'opt_in_yes' && !hasActiveFlow(row, cache, deps.now())) {
        const age = promptAgeMs(row, deps.now());
        if (row.customer_id && age !== null && age >= 0 && age <= PROMPT_ANSWER_WINDOW_MS) {
            await recordAll(deps, tenantId, row, 'opted_in');
            return (await reply(deps, tenantId, row, 'consent_optin', OPT_IN_CONFIRM_TEXT)).enqueued;
        }
        // Sin pregunta pendiente SI es entrada plana: cae al flujo nuevo (saludo), nunca registra consentimiento.
    }

    // (2) pregunta de consentimiento, (3) flujo activo y (4) flujo nuevo: los resuelve el runner.
    return (await runFlow(deps, tenantId, row, cache)) > 0;
}

export async function handleInbound(deps: WhatsAppBotDeps, a: { tenantId: string; wamids: string[] }): Promise<InboundResult> {
    const { data, error } = await deps.rpc('whatsapp_bot_claim_inbound', { p_tenant_id: a.tenantId, p_wamids: a.wamids });
    if (error || !Array.isArray(data)) {
        logEvent(deps.log, 'WARN', 'whatsapp_bot_claim_inbound fallo', { action: ACTION, tenant_id: a.tenantId, sqlstate: error?.code ?? null });
        return { claimed: 0, enqueued: 0 };
    }
    const rows = data as ClaimedInboundRow[];
    // Estado en memoria por conversacion dentro del lote (D2): dos mensajes seguidos del mismo contacto no bifurcan.
    const cache: FlowCache = new Map();
    let enqueued = 0;
    for (const row of rows) {
        try {
            if (await processRow(deps, a.tenantId, row, cache)) enqueued++;
        } catch (e) {
            // Sin mensaje crudo: podria traer datos del payload.
            logEvent(deps.log, 'WARN', 'fila del bot fallo', {
                action: ACTION, tenant_id: a.tenantId, wa_id: row.wa_id, errorName: e instanceof Error ? e.name : 'unknown',
            });
        }
    }
    if (enqueued > 0 && deps.kickSender) {
        try {
            await deps.kickSender();
        } catch (e) {
            logEvent(deps.log, 'WARN', 'kick del sender fallo', { action: ACTION, errorName: e instanceof Error ? e.name : 'unknown' });
        }
    }
    return { claimed: rows.length, enqueued };
}
