/**
 * supabase/functions/_shared/whatsappSender.ts
 * Handler del sender del outbox de WhatsApp. Toda la logica vive aqui (testeable con vitest);
 * `whatsapp-sender/index.ts` solo cablea dependencias.
 *
 * Flujo (design D1/D4/D5/D6/D12): header x-whatsapp-worker-secret (tiempo constante, 401) -> proveedor
 * construido por request (token y version de Graph se leen del env; si faltan, 500 sin reclamar nada)
 * -> rpc whatsapp_outbox_claim(10, 120) -> por fila, en serie: ventana 24h -> provider.send ->
 * clasificacion -> whatsapp_outbox_finish con el lease_token de ESA fila (un worker tardio queda en no-op).
 * Entrega at-least-once: un timeout tras enviar puede duplicar (Meta no tiene idempotency key).
 * Logs: telefonos enmascarados, sin cuerpo, sin secretos (whatsappLog).
 */
import type { LogEntry } from './guestOrder.ts';
import { logEvent } from './whatsappLog.ts';
import { noticeAllowed } from './whatsappNoticeMatrix.ts';
import type { ClassifiedError, WhatsAppProvider } from './whatsappProvider.ts';
import { nextAttemptDelayMs } from './whatsappRetry.ts';
import { timingSafeEqual } from './whatsappSignature.ts';
import { buildTemplatePayload, type TemplateConfig } from './whatsappTemplates.ts';
import { decideSendMode } from './whatsappWindow.ts';

export const CLAIM_LIMIT = 10;
export const LEASE_SECONDS = 120;

export interface ClaimedOutboxRow {
    id: string;
    tenant_id: string;
    account_id: string;
    phone_number_id: string;
    to_wa_id: string | null;
    to_user_id: string | null;
    kind: 'text' | 'template';
    payload: unknown;
    attempts: number;
    max_attempts: number;
    lease_token: string;
    last_inbound_at: string | null;
    event_type: string | null;
    category: 'service' | 'utility' | 'marketing';
    /** Plantilla habilitada del tenant para `event_type` (o null). */
    template: TemplateConfig | null;
    /** Consentimiento evaluado al reclamar; false -> la fila se cancela sin llamar al proveedor. */
    consent_ok: boolean;
    /**
     * Nivel de consentimiento utility vigente al reclamar (2b, D13): 'opted_in' | 'minimal' | 'opted_out' | null (sin fila).
     * Opcional: si el claim no lo expone (SQL 2a/legado) el sender confia solo en `consent_ok`. Cuando viene, se
     * reaplica la matriz TS como defensa en profundidad (un nivel desconocido nunca da mas permisos que minimal).
     */
    consent_level?: string | null;
}

export interface WhatsAppSenderRpcError {
    code?: string;
    message?: string;
}

export interface WhatsAppSenderDeps {
    /** Se invoca en cada request (nunca al cargar el modulo). */
    env: (key: string) => string | undefined;
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: WhatsAppSenderRpcError | null }>;
    /** Proveedor, o fabrica invocada UNA vez por request (despues de autenticar) para leer token/version del env. */
    provider: WhatsAppProvider | ((env: (key: string) => string | undefined) => WhatsAppProvider);
    now: () => Date;
    random: () => number;
    log: (entry: LogEntry) => void;
}

export interface SenderSummary {
    claimed: number;
    sent: number;
    retried: number;
    dead: number;
    template_required: number;
    cancelled: number;
    finish_failed: number;
}

const ACTION = 'whatsapp-sender';
const encoder = new TextEncoder();

const respond = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

type Outcome =
    | { result: 'sent'; wamid: string }
    | { result: 'pending'; error: ClassifiedError; nextAt: string }
    | { result: 'dead'; error: ClassifiedError }
    | { result: 'template_required'; error: ClassifiedError }
    | { result: 'cancelled'; error: ClassifiedError };

function authorized(req: Request, deps: WhatsAppSenderDeps): boolean {
    const expected = deps.env('WHATSAPP_WORKER_SECRET');
    if (!expected) {
        logEvent(deps.log, 'ERROR', 'WHATSAPP_WORKER_SECRET sin configurar', { action: ACTION });
        return false;
    }
    const given = req.headers.get('x-whatsapp-worker-secret') ?? '';
    return timingSafeEqual(encoder.encode(given), encoder.encode(expected));
}

function failureOutcome(row: ClaimedOutboxRow, error: ClassifiedError, deps: WhatsAppSenderDeps): Outcome {
    if (error.class === 'template_required') return { result: 'template_required', error };
    if (error.class === 'permanent') return { result: 'dead', error };
    // retryable: attempts ya incluye este intento (lo incrementa el claim).
    if (row.attempts >= row.max_attempts) return { result: 'dead', error };
    const delay = nextAttemptDelayMs(row.attempts, deps.random(), error.minDelayMs);
    return { result: 'pending', error, nextAt: new Date(deps.now().getTime() + delay).toISOString() };
}

function extractVars(payload: unknown): Record<string, unknown> {
    if (typeof payload !== 'object' || payload === null) return {};
    const vars = (payload as { vars?: unknown }).vars;
    return typeof vars === 'object' && vars !== null && !Array.isArray(vars) ? (vars as Record<string, unknown>) : {};
}

async function decide(row: ClaimedOutboxRow, provider: WhatsAppProvider, deps: WhatsAppSenderDeps): Promise<Outcome> {
    // Consentimiento (2a): nunca se llama al proveedor para una fila sin consentimiento vigente.
    if (row.consent_ok === false) {
        return { result: 'cancelled', error: { class: 'permanent', code: 'no_consent', message: 'recipient has no valid consent' } };
    }
    // Matriz 2b (D13): el nivel pudo bajar entre el encolado y el envio; se reevalua con el nivel reclamado.
    if (row.category === 'utility' && row.consent_level !== undefined && !noticeAllowed(row.consent_level, row.event_type, row.payload)) {
        return { result: 'cancelled', error: { class: 'permanent', code: 'no_consent', message: 'notice not allowed for current consent level' } };
    }
    let kind = row.kind;
    let payload = row.payload;
    // Las plantillas se pueden enviar fuera de la ventana; el texto libre no.
    if (row.kind === 'text' && decideSendMode(row.last_inbound_at, deps.now()) === 'template_required') {
        if (!row.template) {
            return {
                result: 'template_required',
                error: { class: 'template_required', code: 'window_closed', message: 'outside the 24h window; template required' },
            };
        }
        const built = buildTemplatePayload(row.template, extractVars(row.payload));
        if (!built.ok) {
            return {
                result: 'template_required',
                // Solo nombres de variables (no valores): seguro para loguear/persistir.
                error: { class: 'template_required', code: 'template_params_missing', message: `template variables missing: ${built.missing.join(',')}` },
            };
        }
        kind = 'template';
        payload = built.payload;
    }
    try {
        const sent = await provider.send({
            phoneNumberId: row.phone_number_id,
            to: row.to_wa_id,
            toUserId: row.to_user_id,
            kind,
            payload,
        });
        if (sent.ok) return { result: 'sent', wamid: sent.wamid };
        return failureOutcome(row, sent.error, deps);
    } catch (e) {
        // Mensaje fijo: el texto de la excepcion podria contener datos sensibles.
        const error: ClassifiedError = {
            class: 'retryable', code: 'sender_exception', message: `provider threw ${e instanceof Error ? e.name : 'unknown'}`,
        };
        return failureOutcome(row, error, deps);
    }
}

function finishArgs(row: ClaimedOutboxRow, o: Outcome): Record<string, unknown> {
    return {
        p_id: row.id,
        p_lease_token: row.lease_token,
        p_result: o.result,
        p_wamid: o.result === 'sent' ? o.wamid : null,
        p_error_code: o.result === 'sent' ? null : o.error.code,
        p_error: o.result === 'sent' ? null : o.error.message,
        p_next_attempt_at: o.result === 'pending' ? o.nextAt : null,
    };
}

/** true = aplicado, false = no-op (lease vencido), null = fallo de infraestructura (tras 1 reintento). */
async function finish(row: ClaimedOutboxRow, o: Outcome, deps: WhatsAppSenderDeps): Promise<boolean | null> {
    for (let attempt = 1; attempt <= 2; attempt++) {
        try {
            const { data, error } = await deps.rpc('whatsapp_outbox_finish', finishArgs(row, o));
            if (!error) return data === true;
            logEvent(deps.log, 'WARN', 'whatsapp_outbox_finish fallo', {
                action: ACTION, outbox_id: row.id, sqlstate: error.code ?? null, finish_attempt: attempt,
            });
        } catch (e) {
            logEvent(deps.log, 'WARN', 'whatsapp_outbox_finish lanzo', {
                action: ACTION, outbox_id: row.id, errorName: e instanceof Error ? e.name : 'unknown', finish_attempt: attempt,
            });
        }
    }
    return null;
}

export async function handleWhatsAppSender(req: Request, deps: WhatsAppSenderDeps): Promise<Response> {
    if (req.method !== 'POST') return respond(405, { error: 'method not allowed' });
    if (!authorized(req, deps)) {
        logEvent(deps.log, 'WARN', 'secreto de worker invalido', { action: ACTION });
        return respond(401, { error: 'unauthorized' });
    }

    let provider: WhatsAppProvider;
    try {
        provider = typeof deps.provider === 'function' ? deps.provider(deps.env) : deps.provider;
    } catch (e) {
        logEvent(deps.log, 'ERROR', 'proveedor sin configurar', { action: ACTION, errorName: e instanceof Error ? e.name : 'unknown' });
        return respond(500, { error: 'provider unavailable' });
    }

    let rows: ClaimedOutboxRow[];
    try {
        const { data, error } = await deps.rpc('whatsapp_outbox_claim', { p_limit: CLAIM_LIMIT, p_lease_seconds: LEASE_SECONDS });
        if (error || !Array.isArray(data)) {
            logEvent(deps.log, 'ERROR', 'whatsapp_outbox_claim fallo', { action: ACTION, sqlstate: error?.code ?? null });
            return respond(500, { error: 'claim failed' });
        }
        rows = data as ClaimedOutboxRow[];
    } catch (e) {
        logEvent(deps.log, 'ERROR', 'whatsapp_outbox_claim lanzo', { action: ACTION, errorName: e instanceof Error ? e.name : 'unknown' });
        return respond(500, { error: 'claim failed' });
    }

    const summary: SenderSummary = { claimed: rows.length, sent: 0, retried: 0, dead: 0, template_required: 0, cancelled: 0, finish_failed: 0 };
    for (const row of rows) {
        const outcome = await decide(row, provider, deps);
        const applied = await finish(row, outcome, deps);
        const fields = {
            action: ACTION, outbox_id: row.id, to_wa_id: row.to_wa_id, attempts: row.attempts, result: outcome.result,
            error_code: outcome.result === 'sent' ? null : outcome.error.code,
            // Motivo del descarte (sin PII ni cuerpo): consent_ok=false del claim o matriz de nivel.
            ...(outcome.result === 'cancelled' ? { skip_reason: outcome.error.message, consent_level: row.consent_level ?? null } : {}),
        };
        if (applied === null) {
            summary.finish_failed++;
            // Si era un envio exitoso, la fila vuelve a reclamarse al vencer el lease (at-least-once).
            logEvent(deps.log, 'ERROR', 'no se pudo registrar el resultado', fields);
            continue;
        }
        if (!applied) {
            logEvent(deps.log, 'WARN', 'resultado ignorado: lease vencido (otro worker tomo la fila)', fields);
            continue;
        }
        if (outcome.result === 'sent') summary.sent++;
        else if (outcome.result === 'pending') summary.retried++;
        else if (outcome.result === 'dead') summary.dead++;
        else if (outcome.result === 'cancelled') summary.cancelled++;
        else summary.template_required++;
        logEvent(deps.log, 'INFO', 'fila procesada', fields);
    }
    return respond(200, summary);
}
