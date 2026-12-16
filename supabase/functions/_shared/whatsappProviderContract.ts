/**
 * supabase/functions/_shared/whatsappProviderContract.ts
 * Suite de contrato compartida: toda implementacion de WhatsAppProvider (Meta o un fake) debe pasarla.
 * Se importa desde tests; no es un test por si misma (no termina en .test.ts).
 */
import { describe, expect, it } from 'vitest';
import type { WhatsAppProvider } from './whatsappProvider.ts';

export type ContractScenario = 'send-ok' | 'send-retryable-failure' | 'send-permanent-failure' | 'send-throws';

const CLASSES = ['retryable', 'permanent', 'template_required'];
const MSG = { phoneNumberId: '100000000000001', to: '50370000000', kind: 'text' as const, payload: { body: 'hola' } };

export function runProviderContract(name: string, factory: (scenario: ContractScenario) => WhatsAppProvider): void {
    describe(`WhatsAppProvider contract: ${name}`, () => {
        it('parseInbound devuelve grupos con mensajes normalizados', () => {
            const json = {
                object: 'whatsapp_business_account',
                entry: [{ changes: [{ field: 'messages', value: {
                    metadata: { phone_number_id: '100000000000001' },
                    messages: [{ from: '50370000000', id: 'wamid.CONTRACT_1', timestamp: '1766000000', type: 'text', text: { body: 'x' } }],
                } }] }],
            };
            const parsed = factory('send-ok').parseInbound(json);
            expect(parsed.groups).toHaveLength(1);
            expect(parsed.groups[0].messages[0]).toMatchObject({ wamid: 'wamid.CONTRACT_1', wa_id: '50370000000', phone_number_id: '100000000000001' });
        });

        it('send exitoso devuelve ok y un wamid no vacio', async () => {
            const r = await factory('send-ok').send(MSG);
            expect(r.ok).toBe(true);
            if (r.ok) expect(r.wamid.length).toBeGreaterThan(0);
        });

        it('send con fallo reintentable devuelve error clasificado retryable', async () => {
            const r = await factory('send-retryable-failure').send(MSG);
            expect(r.ok).toBe(false);
            if (!r.ok) expect(r.error.class).toBe('retryable');
        });

        it('send con fallo permanente devuelve error clasificado permanent', async () => {
            const r = await factory('send-permanent-failure').send(MSG);
            expect(r.ok).toBe(false);
            if (!r.ok) expect(r.error.class).toBe('permanent');
        });

        it('send nunca lanza: una excepcion interna se clasifica', async () => {
            const r = await factory('send-throws').send(MSG);
            expect(r.ok).toBe(false);
            if (!r.ok) {
                expect(CLASSES).toContain(r.error.class);
                expect(typeof r.error.code).toBe('string');
                expect(typeof r.error.message).toBe('string');
            }
        });

        it('classifyError devuelve una clase valida para un error de red', () => {
            const e = factory('send-ok').classifyError({ httpStatus: null, body: null, networkError: new Error('boom') });
            expect(CLASSES).toContain(e.class);
        });
    });
}
