/**
 * supabase/functions/_shared/whatsappInbound.ts
 * Parser puro del webhook de Meta Cloud API -> eventos normalizados agrupados por phone_number_id.
 * Reglas: nunca lanza; ignora campos desconocidos; guarda solo `messages[i]` / `statuses[i]` /
 * `message_echoes[i]` como payload (jamas `contacts.profile`, design D13).
 */

export type StatusName = 'sent' | 'delivered' | 'read' | 'failed';

/** sent 1 < delivered 2 < read 3 < failed 9 (design D11; el mismo orden se aplica en SQL). */
export const STATUS_RANK: Readonly<Record<StatusName, number>> = { sent: 1, delivered: 2, read: 3, failed: 9 };

interface BaseEvent {
    wamid: string;
    /** Telefono (wa_id). Null cuando Meta solo entrega el BSUID. Siempre hay wa_id o user_id. */
    wa_id: string | null;
    /** BSUID (user_id). Null si Meta no lo envia. */
    user_id: string | null;
    phone_number_id: string;
    /** ISO-8601 (Meta envia segundos epoch como string). */
    timestamp: string;
    payload: Record<string, unknown>;
}

export interface NormalizedMessage extends BaseEvent {
    kind: 'text' | 'unsupported';
    body: string | null;
}

export interface NormalizedEcho extends BaseEvent {
    kind: 'echo';
    body: string | null;
}

export interface NormalizedStatus extends BaseEvent {
    status: StatusName;
    error_code: string | null;
}

export interface PhoneNumberGroup {
    phone_number_id: string;
    messages: NormalizedMessage[];
    echoes: NormalizedEcho[];
    statuses: NormalizedStatus[];
}

export interface ParsedWebhook {
    groups: PhoneNumberGroup[];
}

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

function toIso(ts: unknown): string | null {
    const n = typeof ts === 'string' || typeof ts === 'number' ? Number(ts) : NaN;
    if (!Number.isFinite(n) || n <= 0) return null;
    const d = new Date(n * 1000);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function textBody(item: Rec): string | null {
    const t = item.text;
    return isRec(t) && typeof t.body === 'string' ? t.body : null;
}

export function parseMetaWebhook(json: unknown): ParsedWebhook {
    const groups = new Map<string, PhoneNumberGroup>();
    const seen = new Map<string, Set<string>>();

    const groupFor = (pnid: string): PhoneNumberGroup => {
        let g = groups.get(pnid);
        if (!g) {
            g = { phone_number_id: pnid, messages: [], echoes: [], statuses: [] };
            groups.set(pnid, g);
            seen.set(pnid, new Set());
        }
        return g;
    };

    if (!isRec(json)) return { groups: [] };

    for (const entry of asArray(json.entry)) {
        if (!isRec(entry)) continue;
        for (const change of asArray(entry.changes)) {
            if (!isRec(change) || !isRec(change.value)) continue;
            const value = change.value;
            const pnid = isRec(value.metadata) ? str(value.metadata.phone_number_id) : null;
            if (!pnid) continue;

            for (const m of asArray(value.messages)) {
                if (!isRec(m)) continue;
                const wamid = str(m.id);
                const wa_id = str(m.from);
                const user_id = str(m.from_user_id);
                const timestamp = toIso(m.timestamp);
                if (!wamid || (!wa_id && !user_id) || !timestamp) continue;
                const g = groupFor(pnid);
                const key = `m:${wamid}`;
                if (seen.get(pnid)!.has(key)) continue;
                seen.get(pnid)!.add(key);
                const isText = m.type === 'text';
                g.messages.push({
                    wamid, wa_id, user_id, phone_number_id: pnid, timestamp,
                    kind: isText ? 'text' : 'unsupported',
                    body: isText ? textBody(m) : null,
                    payload: m,
                });
            }

            for (const e of asArray(value.message_echoes)) {
                if (!isRec(e)) continue;
                const wamid = str(e.id);
                const wa_id = str(e.to);
                const user_id = str(e.to_user_id);
                const timestamp = toIso(e.timestamp);
                if (!wamid || (!wa_id && !user_id) || !timestamp) continue;
                const g = groupFor(pnid);
                const key = `e:${wamid}`;
                if (seen.get(pnid)!.has(key)) continue;
                seen.get(pnid)!.add(key);
                g.echoes.push({
                    wamid, wa_id, user_id, phone_number_id: pnid, timestamp,
                    kind: 'echo',
                    body: e.type === 'text' ? textBody(e) : null,
                    payload: e,
                });
            }

            for (const s of asArray(value.statuses)) {
                if (!isRec(s)) continue;
                const wamid = str(s.id);
                const wa_id = str(s.recipient_id);
                const user_id = str(s.recipient_user_id);
                const timestamp = toIso(s.timestamp);
                const status = typeof s.status === 'string' && s.status in STATUS_RANK ? (s.status as StatusName) : null;
                if (!wamid || (!wa_id && !user_id) || !timestamp || !status) continue;
                const firstErr = asArray(s.errors).find(isRec) as Rec | undefined;
                const code = firstErr && (typeof firstErr.code === 'number' || typeof firstErr.code === 'string') ? String(firstErr.code) : null;
                groupFor(pnid).statuses.push({
                    wamid, wa_id, user_id, phone_number_id: pnid, timestamp, status,
                    error_code: status === 'failed' ? code : null,
                    payload: s,
                });
            }
        }
    }

    return { groups: [...groups.values()] };
}

/** Un evento por wamid: el de mayor rango (failed gana y conserva error_code). Orden = primera aparicion. */
export function collapseStatuses(statuses: NormalizedStatus[]): NormalizedStatus[] {
    const best = new Map<string, NormalizedStatus>();
    for (const s of statuses) {
        const cur = best.get(s.wamid);
        if (!cur || STATUS_RANK[s.status] > STATUS_RANK[cur.status]) best.set(s.wamid, s);
    }
    return [...best.values()];
}
