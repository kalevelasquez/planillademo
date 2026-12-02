import { describe, it, expect } from 'vitest';
import { isWebPending } from './webOrderRules';

describe('isWebPending', () => {
    it('true solo para origin web + Pending', () => {
        expect(isWebPending({ origin: 'web', status: 'Pending' })).toBe(true);
    });
    it.each([
        [{ origin: 'web', status: 'Approved' }],
        [{ origin: 'web', status: 'Cancelled' }],
        [{ origin: 'interno', status: 'Pending' }],
        [{ status: 'Pending' }],
        [null],
        [undefined],
    ])('false para %j', (o) => {
        expect(isWebPending(o as any)).toBe(false);
    });
});
