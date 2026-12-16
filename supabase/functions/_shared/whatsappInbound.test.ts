// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { collapseStatuses, parseMetaWebhook, STATUS_RANK, type NormalizedStatus } from './whatsappInbound.ts';

const DIR = new URL('./__fixtures__/whatsapp/', import.meta.url);
const fixture = (n: string) => JSON.parse(readFileSync(new URL(`${n}.json`, DIR), 'utf8'));
const PNID = '100000000000001';
const group = (json: unknown, pnid = PNID) => parseMetaWebhook(json).groups.find((g) => g.phone_number_id === pnid);

describe('parseMetaWebhook - mensajes', () => {
    it('texto: normaliza wamid, wa_id, pnid, timestamp ISO, body', () => {
        const g = group(fixture('inbound-text'))!;
        expect(g.messages).toHaveLength(1);
        expect(g.messages[0]).toMatchObject({
            wamid: 'wamid.TEST_INBOUND_TEXT_0001',
            wa_id: '50370000000',
            phone_number_id: PNID,
            timestamp: new Date(1766000000 * 1000).toISOString(),
            kind: 'text',
            body: 'Hola, quiero hacer un pedido',
        });
        expect(g.echoes).toEqual([]);
        expect(g.statuses).toEqual([]);
    });

    it('payload crudo solo del mensaje, nunca contacts.profile (D13)', () => {
        const g = group(fixture('inbound-text'))!;
        const serialized = JSON.stringify(g.messages[0].payload);
        expect(serialized).toContain('wamid.TEST_INBOUND_TEXT_0001');
        expect(serialized).not.toContain('Cliente Prueba');
        expect(serialized).not.toContain('profile');
    });

    it('tipos no soportados -> kind unsupported, sin body, sin lanzar', () => {
        const g = group(fixture('inbound-unsupported'))!;
        expect(g.messages.map((m) => [m.wamid, m.kind, m.body])).toEqual([
            ['wamid.TEST_INBOUND_IMAGE_0001', 'unsupported', null],
            ['wamid.TEST_INBOUND_STICKER_0001', 'unsupported', null],
            ['wamid.TEST_INBOUND_REACTION_0001', 'unsupported', null],
            ['wamid.TEST_INBOUND_UNSUPPORTED_0001', 'unsupported', null],
        ]);
    });

    it('type "unsupported" (131051) conserva errors y unsupported.type en el payload', () => {
        const g = group(fixture('inbound-unsupported'))!;
        const m = g.messages.find((x) => x.wamid === 'wamid.TEST_INBOUND_UNSUPPORTED_0001')!;
        expect(m.payload).toMatchObject({ type: 'unsupported', unsupported: { type: 'poll_update' }, errors: [{ code: 131051 }] });
    });

    it('campos desconocidos se ignoran', () => {
        const json = fixture('inbound-text');
        json.entry[0].changes[0].value.campo_nuevo = { x: 1 };
        json.entry[0].changes[0].value.messages[0].otro = 'z';
        expect(group(json)!.messages[0].body).toBe('Hola, quiero hacer un pedido');
    });

    it.each([[null], [undefined], ['str'], [42], [[]], [{}], [{ entry: 'x' }], [{ entry: [null, 3, {}] }], [{ entry: [{ changes: [{ value: null }] }] }]])(
        'entrada invalida %j -> resultado vacio sin lanzar',
        (input) => {
            expect(parseMetaWebhook(input)).toEqual({ groups: [] });
        },
    );

    it('mensaje sin id o sin from se descarta', () => {
        const json = fixture('inbound-text');
        delete json.entry[0].changes[0].value.messages[0].id;
        expect(group(json)).toBeUndefined();
    });
});

describe('parseMetaWebhook - estados', () => {
    it.each(['sent', 'delivered', 'read'])('status-%s', (s) => {
        const g = group(fixture(`status-${s}`))!;
        expect(g.statuses).toHaveLength(1);
        expect(g.statuses[0]).toMatchObject({
            wamid: 'wamid.TEST_OUT_0001',
            wa_id: '50370000000',
            phone_number_id: PNID,
            status: s,
            error_code: null,
        });
        expect(g.messages).toEqual([]);
    });

    it('failed conserva error_code como string', () => {
        const g = group(fixture('status-failed'))!;
        expect(g.statuses[0]).toMatchObject({ status: 'failed', error_code: '131047' });
    });

    it('estado desconocido (p. ej. deleted) se ignora', () => {
        const json = fixture('status-sent');
        json.entry[0].changes[0].value.statuses[0].status = 'deleted';
        expect(group(json)).toBeUndefined();
    });
});

describe('parseMetaWebhook - echoes (coexistencia)', () => {
    it('smb_message_echoes va a echoes, nunca a messages', () => {
        const g = group(fixture('smb-message-echo'))!;
        expect(g.messages).toEqual([]);
        expect(g.echoes).toHaveLength(1);
        expect(g.echoes[0]).toMatchObject({
            wamid: 'wamid.TEST_ECHO_0001',
            wa_id: '50370000000',
            kind: 'echo',
            phone_number_id: PNID,
        });
    });
});

describe('parseMetaWebhook - multi-entry', () => {
    it('agrupa por phone_number_id y deduplica wamid dentro del lote', () => {
        const parsed = parseMetaWebhook(fixture('multi-entry'));
        expect(parsed.groups.map((g) => g.phone_number_id)).toEqual([PNID, '100000000000002']);
        const g1 = group(fixture('multi-entry'))!;
        expect(g1.messages.map((m) => m.wamid)).toEqual(['wamid.TEST_MULTI_M1']);
        expect(g1.statuses.map((s) => s.status)).toEqual(['sent', 'delivered']);
        const g2 = group(fixture('multi-entry'), '100000000000002')!;
        expect(g2.messages.map((m) => m.wamid)).toEqual(['wamid.TEST_MULTI_M2']);
        expect(g2.statuses.map((s) => s.status)).toEqual(['read']);
    });
});

describe('parseMetaWebhook - todos los fixtures de entrada', () => {
    const inbound = readdirSync(DIR).filter((f) => /^(inbound|status|smb|multi)/.test(f));
    it('hay fixtures de entrada', () => {
        expect(inbound.length).toBe(8);
    });
    it.each(inbound)('%s se parsea y produce al menos un evento', (f) => {
        const parsed = parseMetaWebhook(JSON.parse(readFileSync(new URL(f, DIR), 'utf8')));
        const total = parsed.groups.reduce((n, g) => n + g.messages.length + g.echoes.length + g.statuses.length, 0);
        expect(total).toBeGreaterThan(0);
    });
});

describe('STATUS_RANK / collapseStatuses', () => {
    const st = (wamid: string, status: NormalizedStatus['status'], error_code: string | null = null, ts = '2026-01-01T00:00:00.000Z'): NormalizedStatus => ({
        wamid, wa_id: '50370000000', user_id: null, phone_number_id: PNID, timestamp: ts, status, error_code, payload: {},
    });

    it('rangos sent < delivered < read < failed', () => {
        expect(STATUS_RANK).toEqual({ sent: 1, delivered: 2, read: 3, failed: 9 });
    });

    it('conserva el de mayor rango por wamid', () => {
        const out = collapseStatuses([st('A', 'read'), st('A', 'delivered'), st('A', 'sent'), st('B', 'sent')]);
        expect(out.map((s) => [s.wamid, s.status])).toEqual([['A', 'read'], ['B', 'sent']]);
    });

    it('failed gana sobre read y conserva error_code', () => {
        const out = collapseStatuses([st('A', 'read'), st('A', 'failed', '131047'), st('A', 'delivered')]);
        expect(out).toHaveLength(1);
        expect(out[0]).toMatchObject({ status: 'failed', error_code: '131047' });
    });

    it('lote de 1000 estados colapsa a un evento por wamid', () => {
        const batch: NormalizedStatus[] = [];
        for (let i = 0; i < 250; i++) {
            for (const s of ['sent', 'delivered', 'read', 'sent'] as const) batch.push(st(`W${i}`, s));
        }
        expect(batch).toHaveLength(1000);
        const out = collapseStatuses(batch);
        expect(out).toHaveLength(250);
        expect(out.every((s) => s.status === 'read')).toBe(true);
    });

    it('lote vacio -> vacio', () => {
        expect(collapseStatuses([])).toEqual([]);
    });
});

describe('parseMetaWebhook - BSUID (user_id)', () => {
    const BSUID = 'US.TEST000000000000001';
    type Rec = Record<string, unknown>;
    type Item = Record<string, unknown>;
    const valueOf = (json: Rec) => ((json.entry as Rec[])[0].changes as Rec[])[0].value as Record<string, Item[]>;

    it('mensaje con phone + BSUID: emite wa_id y user_id (from_user_id)', () => {
        const m = group(fixture('inbound-text'))!.messages[0];
        expect(m.wa_id).toBe('50370000000');
        expect(m.user_id).toBe(BSUID);
    });

    it('mensaje solo con BSUID (sin from): se acepta con wa_id null', () => {
        const json = fixture('inbound-text') as Rec;
        delete valueOf(json).messages[0].from;
        const m = group(json)!.messages[0];
        expect(m).toMatchObject({ wamid: 'wamid.TEST_INBOUND_TEXT_0001', wa_id: null, user_id: BSUID, kind: 'text' });
    });

    it('mensaje sin phone ni BSUID se descarta (y no crea grupo)', () => {
        const json = fixture('inbound-text') as Rec;
        delete valueOf(json).messages[0].from;
        delete valueOf(json).messages[0].from_user_id;
        expect(parseMetaWebhook(json).groups).toEqual([]);
    });

    it('mensaje sin BSUID (variante antigua): user_id null', () => {
        const json = fixture('inbound-text') as Rec;
        delete valueOf(json).messages[0].from_user_id;
        expect(group(json)!.messages[0]).toMatchObject({ wa_id: '50370000000', user_id: null });
    });

    it('estado con recipient_user_id y sin recipient_id: se acepta', () => {
        const json = fixture('status-sent') as Rec;
        delete valueOf(json).statuses[0].recipient_id;
        const s = group(json)!.statuses[0];
        expect(s).toMatchObject({ wamid: 'wamid.TEST_OUT_0001', status: 'sent', wa_id: null, user_id: BSUID });
    });

    it('estado con phone y BSUID emite ambos; sin ninguno se descarta', () => {
        expect(group(fixture('status-sent'))!.statuses[0]).toMatchObject({ wa_id: '50370000000', user_id: BSUID });
        const json = fixture('status-sent') as Rec;
        delete valueOf(json).statuses[0].recipient_id;
        delete valueOf(json).statuses[0].recipient_user_id;
        expect(parseMetaWebhook(json).groups).toEqual([]);
    });

    it('eco con to_user_id y sin to: se acepta con wa_id null', () => {
        const json = fixture('smb-message-echo') as Rec;
        delete valueOf(json).message_echoes[0].to;
        const e = group(json)!.echoes[0];
        expect(e).toMatchObject({ wamid: 'wamid.TEST_ECHO_0001', kind: 'echo', wa_id: null, user_id: BSUID });
    });

    it('eco con phone y BSUID emite ambos; sin ninguno se descarta', () => {
        expect(group(fixture('smb-message-echo'))!.echoes[0]).toMatchObject({ wa_id: '50370000000', user_id: BSUID });
        const json = fixture('smb-message-echo') as Rec;
        delete valueOf(json).message_echoes[0].to;
        delete valueOf(json).message_echoes[0].to_user_id;
        expect(parseMetaWebhook(json).groups).toEqual([]);
    });
});
