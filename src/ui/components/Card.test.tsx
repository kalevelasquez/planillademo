import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Card } from './Card';

describe('Card', () => {
    it('usa superficie paper y borde suave por defecto', () => {
        render(<Card>hola</Card>);
        const el = screen.getByText('hola');
        expect(el.className).toContain('bg-surface-paper');
        expect(el.className).toContain('border-border');
        expect(el.className).not.toContain('bg-white');
    });

    it('mezcla className', () => {
        render(<Card className="p-4 custom">x</Card>);
        expect(screen.getByText('x').className).toContain('custom');
    });

    it('onClick sigue funcionando', () => {
        const onClick = vi.fn();
        render(<Card onClick={onClick}>c</Card>);
        fireEvent.click(screen.getByText('c'));
        expect(onClick).toHaveBeenCalledTimes(1);
    });
});
