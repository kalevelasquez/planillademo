// @vitest-environment node
// Sanidad de integracion (task 4.5): el sender real contra un rpc EN MEMORIA que modela la semantica de
// whatsapp_outbox_claim / whatsapp_outbox_finish (lease, token, attempts, dead). TS puro, sin base de datos.
import { describe, expect, it, vi } from 'vitest';
import { handleWhatsAppSender, type WhatsAppSenderDeps } from './whatsappSender.ts';
import type { SendResult, WhatsAppProvider } from './whatsappProvider.ts';
import type { LogEntry } from './guestOrder.ts';

type Status = 'pending' | 'sending' | 'sent' | 'template_required' | 'dead';
interface Row {
    id: string; status: Status; attempts: number; max_attempts: number; next_attempt_at: number;
    lease_until: number | null; lease_token: string | null; sent_wamid: string | null; last_error_code: string | null;
}

class FakeOutbox {
    rows: Row[] = [];
    clock = Date.parse('2026-12-15T12:00:00.000Z');
    private seq = 0;

    add(id: string, maxAttempts = 8): void {
        this.rows.push({ id, status: 'pending', attempts: 0, max_attempts: maxAttempts, next_attempt_at: this.clock, lease_until: null, lease_token: null, sent_wamid: null, last_error_code: null });
    }
    get(id: string): Row { return this.rows.find((r) => r.id === id)!; }

    claim(limit: number, leaseSeconds: number) {
        // (a) agotadas -> dead
        for (const r of this.rows) {
            if (r.attempts >= r.max_attempts && ((r.status === 'sending' && (r.lease_until ?? 0) < this.clock) || r.status === 'pending')) {
                r.status = 'dead'; r.lease_token = null; r.lease_until = null; r.last_error_code = r.last_error_code ?? 'attempts_exhausted';
            }
        }
        // (b) vencidas: pending con next_attempt_at <= now, o sending con lease vencido
        const due = this.rows
            .filter((r) => (r.status === 'pending' && r.next_attempt_at <= this.clock) || (r.status === 'sending' && (r.lease_until ?? 0) < this.clock))
            .sort((a, b) => a.next_attempt_at - b.next_attempt_at || a.id.localeCompare(b.id))
            .slice(0, limit);
        return due.map((r) => {
            r.status = 'sending'; r.attempts += 1; r.lease_token = `tok-${++this.seq}`; r.lease_until = this.clock + leaseSeconds * 1000;
            return {
                id: r.id, tenant_id: 't1', account_id: 'a1', phone_number_id: '100000000000001', to_wa_id: '50370000000', to_user_id: null,
                kind: 'text', payload: { body: 'hola' }, attempts: r.attempts, max_attempts: r.max_attempts, lease_token: r.lease_token,
                last_inbound_at: new Date(this.clock - 3600_000).toISOString(),
            };
        });
    }

    finish(a: Record<string, unknown>): boolean {
        const r = this.get(String(a.p_id));
        if (!r || r.status !== 'sending' || r.lease_token !== a.p_lease_token) return false;
        let result = String(a.p_result) as Status;
        if (result === 'pending' && r.attempts >= r.max_attempts) result = 'dead';
        r.status = result; r.lease_token = null; r.lease_until = null;
        r.last_error_code = (a.p_error_code as string | null) ?? null;
        if (result === 'sent') r.sent_wamid = a.p_wamid as string;
        if (result === 'pending') r.next_attempt_at = Date.parse(String(a.p_next_attempt_at));
        return true;
    }

    rpc = async (fn: string, args: Record<string, unknown>) => {
        if (fn === 'whatsapp_outbox_claim') return { data: this.claim(Number(args.p_limit), Number(args.p_lease_seconds)), error: null };
        if (fn === 'whatsapp_outbox_finish') return { data: this.finish(args), error: null };
        return { data: null, error: { code: 'XX000' } };
    };
}

const fail = (cls: 'retryable' | 'permanent'): SendResult => ({ ok: false, error: { class: cls, code: '131000', message: 'boom' } });

function setup(results: SendResult[]) {
    const db = new FakeOutbox();
    const queue = [...results];
    const send = vi.fn(async (): Promise<SendResult> => queue.shift() ?? { ok: true, wamid: 'wamid.DEFAULT' });
    const provider: WhatsAppProvider = { parseInbound: () => ({ groups: [] }), classifyError: () => ({ class: 'retryable', code: 'x', message: 'x' }), send };
    const logs: LogEntry[] = [];
    const deps: WhatsAppSenderDeps = {
        env: (k) => (k === 'WHATSAPP_WORKER_SECRET' ? 'dummy-worker-secret' : undefined),
        rpc: db.rpc, provider, now: () => new Date(db.clock), random: () => 0, log: (e) => logs.push(e),
    };
    const tick = async () => {
        const res = await handleWhatsAppSender(new Request('http://x/', { method: 'POST', headers: { 'x-whatsapp-worker-secret': 'dummy-worker-secret' } }), deps);
        return (await res.json()) as Record<string, number>;
    };
    return { db, send, tick, deps };
}

describe('sender + outbox en memoria - matriz 2b', () => {
    it('aviso Delivered reclamado con consent_level minimal: queda cancelled y nunca llega al proveedor', async () => {
        const { db, send, tick } = setup([]);
        db.add('r1');
        const origClaim = db.claim.bind(db);
        db.claim = (limit: number, lease: number) =>
            origClaim(limit, lease).map((r) => ({
                ...r, category: 'utility', event_type: 'order_status', consent_ok: true, consent_level: 'minimal',
                payload: { body: 'hola', order_status: 'Delivered' },
            }));
        expect(await tick()).toMatchObject({ claimed: 1, cancelled: 1, sent: 0 });
        expect(send).not.toHaveBeenCalled();
        expect(db.get('r1')).toMatchObject({ status: 'cancelled', last_error_code: 'no_consent' });
    });
});

describe('sender + outbox en memoria', () => {
    it('pending -> sending -> pending (reintento) -> sent', async () => {
        const { db, send, tick } = setup([fail('retryable'), { ok: true, wamid: 'wamid.FINAL' }]);
        db.add('r1');

        expect(await tick()).toMatchObject({ claimed: 1, retried: 1 });
        expect(db.get('r1')).toMatchObject({ status: 'pending', attempts: 1, lease_token: null });
        expect(db.get('r1').next_attempt_at).toBeGreaterThan(db.clock);

        // todavia no vence el backoff: nada que reclamar
        expect(await tick()).toMatchObject({ claimed: 0 });
        expect(send).toHaveBeenCalledTimes(1);

        db.clock = db.get('r1').next_attempt_at;
        expect(await tick()).toMatchObject({ claimed: 1, sent: 1 });
        expect(db.get('r1')).toMatchObject({ status: 'sent', attempts: 2, sent_wamid: 'wamid.FINAL' });
    });

    it('agotamiento: tras max_attempts reintentables la fila queda dead y no se reclama mas', async () => {
        const { db, send, tick } = setup([fail('retryable'), fail('retryable'), fail('retryable')]);
        db.add('r1', 2);
        await tick();
        db.clock = db.get('r1').next_attempt_at;
        expect(await tick()).toMatchObject({ claimed: 1, dead: 1 });
        expect(db.get('r1')).toMatchObject({ status: 'dead', attempts: 2 });
        const calls = send.mock.calls.length;
        db.clock += 10 * 3600_000;
        expect(await tick()).toMatchObject({ claimed: 0 });
        expect(await tick()).toMatchObject({ claimed: 0 });
        expect(send).toHaveBeenCalledTimes(calls);
    });

    it('permanente -> dead al primer intento y nunca vuelve', async () => {
        const { db, tick } = setup([fail('permanent')]);
        db.add('r1');
        expect(await tick()).toMatchObject({ claimed: 1, dead: 1 });
        db.clock += 3600_000;
        expect(await tick()).toMatchObject({ claimed: 0 });
    });

    it('worker tardio con token viejo es no-op: el lease nuevo sigue vigente', async () => {
        const { db } = setup([]);
        db.add('r1');
        const [first] = db.claim(10, 120);
        db.clock += 121_000; // vence el lease del worker A
        const [second] = db.claim(10, 120); // worker B reclama la misma fila
        expect(second.id).toBe('r1');
        expect(second.lease_token).not.toBe(first.lease_token);

        const late = db.finish({ p_id: 'r1', p_lease_token: first.lease_token, p_result: 'sent', p_wamid: 'wamid.LATE' });
        expect(late).toBe(false);
        expect(db.get('r1')).toMatchObject({ status: 'sending', lease_token: second.lease_token, sent_wamid: null });

        expect(db.finish({ p_id: 'r1', p_lease_token: second.lease_token, p_result: 'sent', p_wamid: 'wamid.OK' })).toBe(true);
        expect(db.get('r1')).toMatchObject({ status: 'sent', sent_wamid: 'wamid.OK' });
    });

    it('lease vencido sin finish: la fila se reclama de nuevo; si ya agoto intentos pasa a dead', async () => {
        const { db } = setup([]);
        db.add('r1', 1);
        db.claim(10, 120); // attempts=1=max, el worker muere sin finish
        db.clock += 121_000;
        expect(db.claim(10, 120)).toEqual([]);
        expect(db.get('r1').status).toBe('dead');
    });

    it('un lote mixto procesa cada fila con su propio token', async () => {
        const { db, tick } = setup([{ ok: true, wamid: 'wamid.A' }, fail('permanent'), { ok: true, wamid: 'wamid.C' }]);
        db.add('a'); db.add('b'); db.add('c');
        expect(await tick()).toMatchObject({ claimed: 3, sent: 2, dead: 1 });
        expect(db.get('a').status).toBe('sent');
        expect(db.get('b').status).toBe('dead');
        expect(db.get('c').status).toBe('sent');
    });
});
