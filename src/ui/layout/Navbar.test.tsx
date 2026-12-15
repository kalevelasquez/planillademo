import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Navbar } from './Navbar';

vi.mock('./NotificationBell', () => ({ NotificationBell: () => <div data-testid="bell" /> }));
vi.mock('./UserMenu', () => ({ UserMenu: () => <div data-testid="user-menu" /> }));

describe('Navbar', () => {
    it('muestra el breadcrumb "Teknergy / <Pantalla>"', () => {
        render(<Navbar title="Pedidos" />);
        const crumb = screen.getByRole('navigation', { name: /Teknergy/ });
        expect(crumb).toHaveTextContent('Teknergy');
        expect(crumb).toHaveTextContent('/');
        expect(screen.getByText('Pedidos')).toHaveAttribute('aria-current', 'page');
    });

    it('otra pantalla cambia el ultimo tramo', () => {
        render(<Navbar title="Vacaciones" />);
        expect(screen.getByText('Vacaciones')).toHaveAttribute('aria-current', 'page');
        expect(screen.queryByText('Pedidos')).not.toBeInTheDocument();
    });

    it('ruta desconocida (title vacio) muestra solo la raiz', () => {
        render(<Navbar title="" />);
        expect(screen.getByText('Teknergy')).toBeInTheDocument();
        expect(screen.queryByText('/')).not.toBeInTheDocument();
        expect(document.querySelector('[aria-current="page"]')).toBeNull();
    });

    it('conserva NotificationBell y UserMenu', () => {
        render(<Navbar title="Pedidos" />);
        expect(screen.getByTestId('bell')).toBeInTheDocument();
        expect(screen.getByTestId('user-menu')).toBeInTheDocument();
    });
});
