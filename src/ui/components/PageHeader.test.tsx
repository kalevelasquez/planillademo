import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Package } from 'lucide-react';
import { PageHeader } from './PageHeader';

describe('PageHeader', () => {
    it('legacy: icon + title + description se muestran', () => {
        const { container } = render(<PageHeader icon={Package} title="Pedidos" description="Lista" />);
        expect(screen.getByRole('heading', { level: 1, name: 'Pedidos' })).toBeInTheDocument();
        expect(screen.getByText('Lista')).toBeInTheDocument();
        expect(container.querySelector('svg')).not.toBeNull();
    });

    it('eyebrow aparece antes del titulo', () => {
        render(<PageHeader eyebrow="OPERACION" title="Despacho" />);
        const eyebrow = screen.getByText('OPERACION');
        const title = screen.getByRole('heading', { name: 'Despacho' });
        expect(eyebrow.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('renderiza actions', () => {
        render(<PageHeader title="T" actions={<button>Nuevo</button>} />);
        expect(screen.getByRole('button', { name: 'Nuevo' })).toBeInTheDocument();
    });

    it('sin icon no hay caja de icono', () => {
        const { container } = render(<PageHeader title="T" />);
        expect(container.querySelector('svg')).toBeNull();
    });

    it('sin eyebrow/actions/description no hay contenedores vacios', () => {
        const { container } = render(<PageHeader title="T" />);
        expect(container.querySelectorAll('p').length).toBe(0);
        expect(container.querySelectorAll('div:empty').length).toBe(0);
    });

    it('conserva el borde inferior por defecto', () => {
        const { container } = render(<PageHeader title="T" />);
        expect((container.firstElementChild as HTMLElement).className).toContain('border-b');
    });
});
