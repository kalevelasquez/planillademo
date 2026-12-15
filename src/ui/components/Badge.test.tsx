import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Badge, type BadgeVariant } from './Badge';

const get = (label: string) => screen.getByText(label).parentElement as HTMLElement;

describe('Badge', () => {
    it.each(['pending', 'approved', 'preparing', 'ok', 'alert', 'whatsapp', 'web'] as const)(
        'variante %s aplica tokens bg/fg propios',
        (v) => {
            render(<Badge variant={v} label="x" />);
            const el = get('x');
            expect(el.className).toContain(`bg-status-${v}-bg`);
            expect(el.className).toContain(`text-status-${v}-fg`);
        },
    );

    it('neutral usa superficie suave', () => {
        render(<Badge variant="neutral" label="n" />);
        expect(get('n').className).toContain('bg-surface-soft');
    });

    it.each(['success', 'warning', 'error', 'info', 'accent', 'delivered', 'primary'] as BadgeVariant[])(
        'variante legacy %s sigue renderizando',
        (v) => {
            render(<Badge variant={v} label="legacy" dot />);
            expect(screen.getByText('legacy')).toBeInTheDocument();
        },
    );

    it('dot renderiza el punto', () => {
        const { container } = render(<Badge variant="pending" label="d" dot />);
        expect(container.querySelectorAll('span span').length).toBe(2);
    });
});
