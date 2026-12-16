// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { decideSendMode } from './whatsappWindow.ts';

const NOW = new Date('2026-12-15T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const H = 3600_000;
const M = 60_000;

describe('decideSendMode (D12)', () => {
    it('sin inbound previo -> template_required', () => {
        expect(decideSendMode(null, NOW)).toBe('template_required');
    });
    it('23h -> free_text', () => {
        expect(decideSendMode(ago(23 * H), NOW)).toBe('free_text');
    });
    it('23h49m59s -> free_text', () => {
        expect(decideSendMode(ago(23 * H + 49 * M + 59_000), NOW)).toBe('free_text');
    });
    it('exactamente 23h50m -> template_required', () => {
        expect(decideSendMode(ago(23 * H + 50 * M), NOW)).toBe('template_required');
    });
    it('exactamente 24h y mas -> template_required', () => {
        expect(decideSendMode(ago(24 * H), NOW)).toBe('template_required');
        expect(decideSendMode(ago(30 * H), NOW)).toBe('template_required');
    });
    it('inbound en el futuro (skew de reloj) -> free_text', () => {
        expect(decideSendMode(new Date(NOW.getTime() + 5 * M), NOW)).toBe('free_text');
    });
    it('acepta string ISO', () => {
        expect(decideSendMode(ago(1 * H).toISOString(), NOW)).toBe('free_text');
        expect(decideSendMode(ago(25 * H).toISOString(), NOW)).toBe('template_required');
    });
    it('string invalido -> template_required', () => {
        expect(decideSendMode('no-es-fecha', NOW)).toBe('template_required');
    });
    it('es pura: no lee Date.now()', () => {
        const real = Date.now;
        Date.now = () => { throw new Error('Date.now no debe leerse'); };
        try {
            expect(decideSendMode(ago(1 * H), NOW)).toBe('free_text');
        } finally {
            Date.now = real;
        }
    });
});
