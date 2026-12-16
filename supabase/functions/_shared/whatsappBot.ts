/**
 * supabase/functions/_shared/whatsappBot.ts
 * Despachador de entrada del bot 2a (design D8-D10): tras el ingest, reclama los mensajes de texto
 * (at-most-once via `whatsapp_bot_claim_inbound`) y por cada uno:
 *   - BAJA/STOP/PARAR/CANCELAR -> opt-out marketing+utility + confirmacion.
 *   - SI (solo si el bot pregunto hace <24 h y hay cliente) -> opt-in marketing+utility + confirmacion.
 *   - otro texto de un cliente sin consentimientos y no consultado en 30 dias -> pregunta de opt-in.
 * Todo con dependencias inyectadas. Logs sin cuerpo ni telefonos completos (whatsappLog).
 */
import type { LogEntry } from './guestOrder.ts';
import { classifyKeyword } from './whatsappKeywords.ts';
import { logEvent } from './whatsappLog.ts';
import { buildDedupeKey, enqueueOutbound, type EnqueueResult } from './whatsappOutbox.ts';

export const PROMPT_TEXT =
    '¿Querés recibir avisos de tus pedidos y recordatorios de compra por WhatsApp? Respondé SI para aceptar. Podés darte de baja cuando quieras escribiendo BAJA.';
export const OPT_OUT_CONFIRM_TEXT =
    'Listo, no te enviaremos más avisos ni recordatorios por WhatsApp. Si cambiás de opinión, avisanos por aquí.';
export const OPT_IN_CONFIRM_TEXT = '¡Gracias! Te avisaremos por aquí. Escribí BAJA cuando quieras dejar de recibirlos.';

const PROMPT_ANSWER_WINDOW_MS = 24 * 3600_000;
const PROMPT_COOLDOWN_MS = 30 * 24 * 3600_000;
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
    has_consent_rows: boolean;
}

export interface WhatsAppBotDeps {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { code?: string; message?: string } | null }>;
    now: () => Date;
    log: (entry: LogEntry) => void;
    /** Best effort: dispara el sender para no esperar al cron. Los fallos se registran y se ignoran. */
    kickSender?: () => Promise<void>;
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

/** Devuelve true si encolo una respuesta. */
async function processRow(deps: WhatsAppBotDeps, tenantId: string, row: ClaimedInboundRow): Promise<boolean> {
    const intent = classifyKeyword(row.body);

    if (intent === 'opt_out') {
        await recordAll(deps, tenantId, row, 'opted_out');
        return (await reply(deps, tenantId, row, 'consent_optout', OPT_OUT_CONFIRM_TEXT)).enqueued;
    }

    const age = promptAgeMs(row, deps.now());

    if (intent === 'opt_in_yes') {
        if (!row.customer_id || age === null || age < 0 || age > PROMPT_ANSWER_WINDOW_MS) return false;
        await recordAll(deps, tenantId, row, 'opted_in');
        return (await reply(deps, tenantId, row, 'consent_optin', OPT_IN_CONFIRM_TEXT)).enqueued;
    }

    if (!row.customer_id || row.has_consent_rows) return false;
    if (age !== null && age < PROMPT_COOLDOWN_MS) return false;
    const result = await reply(deps, tenantId, row, 'consent_prompt', PROMPT_TEXT);
    if (!result.enqueued) return false;
    const { error } = await deps.rpc('whatsapp_bot_mark_prompted', { p_conversation_id: row.conversation_id });
    if (error) logEvent(deps.log, 'WARN', 'mark_prompted fallo', { action: ACTION, sqlstate: error.code ?? null });
    return true;
}

export async function handleInbound(deps: WhatsAppBotDeps, a: { tenantId: string; wamids: string[] }): Promise<InboundResult> {
    const { data, error } = await deps.rpc('whatsapp_bot_claim_inbound', { p_tenant_id: a.tenantId, p_wamids: a.wamids });
    if (error || !Array.isArray(data)) {
        logEvent(deps.log, 'WARN', 'whatsapp_bot_claim_inbound fallo', { action: ACTION, tenant_id: a.tenantId, sqlstate: error?.code ?? null });
        return { claimed: 0, enqueued: 0 };
    }
    const rows = data as ClaimedInboundRow[];
    let enqueued = 0;
    for (const row of rows) {
        try {
            if (await processRow(deps, a.tenantId, row)) enqueued++;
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
