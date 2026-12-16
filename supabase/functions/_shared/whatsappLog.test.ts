// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { maskPhone, type LogEntry } from './guestOrder.ts';
import { logEvent, sanitizeLogFields } from './whatsappLog.ts';

describe('sanitizeLogFields', () => {
    it('enmascara telefonos con maskPhone (reuso, no reimplementacion)', () => {
        const out = sanitizeLogFields({ wa_id: '50370000000', to: '50371112222', to_wa_id: '50373334444', from: '50375556666' });
        expect(out).toEqual({
            wa_id: maskPhone('50370000000'), to: maskPhone('50371112222'),
            to_wa_id: maskPhone('50373334444'), from: maskPhone('50375556666'),
        });
        expect(out.wa_id).toBe('***0000');
    });

    it('elimina body, signature, token, secret, authorization y payload', () => {
        const out = sanitizeLogFields({
            body: 'hola', signature: 'sha256=abc', access_token: 'EAAxxx', app_secret: 's', Authorization: 'Bearer x', payload: { a: 1 }, ok: 1,
        });
        expect(out).toEqual({ ok: 1 });
    });

    it('recorre objetos y arrays anidados', () => {
        const out = sanitizeLogFields({ events: [{ wa_id: '50370000000', body: 'x', n: 1 }], meta: { to: '50371112222' } });
        expect(out).toEqual({ events: [{ wa_id: '***0000', n: 1 }], meta: { to: '***2222' } });
    });

    it('conserva ids que no son telefonos (phone_number_id)', () => {
        expect(sanitizeLogFields({ phone_number_id: '100000000000001' })).toEqual({ phone_number_id: '100000000000001' });
    });
});

describe('logEvent', () => {
    it('emite una linea sin el numero completo ni secretos', () => {
        const log = vi.fn<(e: LogEntry) => void>();
        logEvent(log, 'WARN', 'cuenta desconocida', { wa_id: '50370000000', body: 'secreto', signature: 'sha256=zzz', phone_number_id: '1' });
        expect(log).toHaveBeenCalledTimes(1);
        const line = JSON.stringify(log.mock.calls[0][0]);
        expect(line).not.toContain('50370000000');
        expect(line).not.toContain('secreto');
        expect(line).not.toContain('sha256=zzz');
        expect(log.mock.calls[0][0]).toMatchObject({ level: 'WARN', message: 'cuenta desconocida', context: { wa_id: '***0000', phone_number_id: '1' } });
    });
});
