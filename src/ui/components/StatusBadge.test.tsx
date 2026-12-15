import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { StatusBadge } from './StatusBadge';

const cls = (status: string, customLabel?: string) => {
    const { container } = render(<StatusBadge status={status} customLabel={customLabel} />);
    return (container.firstElementChild as HTMLElement).className;
};

describe('StatusBadge', () => {
    it('Pending y In Preparation tienen tonos distintos', () => {
        expect(cls('Pending')).toContain('bg-status-pending-bg');
        expect(cls('In Preparation')).toContain('bg-status-preparing-bg');
    });

    it('Approved/Delivered/Cancelled usan su tono', () => {
        expect(cls('Approved')).toContain('bg-status-approved-bg');
        expect(cls('Delivered')).toContain('bg-status-ok-bg');
        expect(cls('Cancelled')).toContain('bg-status-alert-bg');
    });

    it('customLabel usa el mismo mapeo y muestra la etiqueta', () => {
        const { container, getByText } = render(<StatusBadge status="pending" customLabel="Por aprobar" />);
        expect(getByText('Por aprobar')).toBeInTheDocument();
        expect((container.firstElementChild as HTMLElement).className).toContain('bg-status-pending-bg');
    });

    it('estado desconocido -> neutral con el texto crudo, sin lanzar', () => {
        const { getByText } = render(<StatusBadge status="Weird" />);
        expect(getByText('Weird')).toBeInTheDocument();
    });
});
