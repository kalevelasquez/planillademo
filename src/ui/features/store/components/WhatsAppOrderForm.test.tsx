import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import React from 'react';

vi.mock('./CaptchaSlot', () => ({
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- forwardRef exige la firma (props, ref)
    CaptchaSlot: React.forwardRef((props: { siteKey?: string; action?: string }, _ref) => (
        <div data-testid="captcha" data-sitekey={props.siteKey} data-action={props.action} />
    )),
}));

import { WhatsAppOrderForm, type WhatsAppOrderFormProps } from './WhatsAppOrderForm';

const base = (over: Partial<WhatsAppOrderFormProps> = {}): WhatsAppOrderFormProps => ({
    isGuest: true,
    account: null,
    values: { name: '', phone: '', address: '', notes: '', companyWebsite: '' },
    fieldErrors: {},
    onChange: vi.fn(),
    submitting: false,
    error: null,
    notice: null,
    siteKey: 'site-key',
    captchaRef: { current: null },
    onToken: vi.fn(),
    onExpire: vi.fn(),
    onCaptchaError: vi.fn(),
    onSubmit: vi.fn(),
    onCancel: vi.fn(),
    ...over,
});

const renderForm = (props: WhatsAppOrderFormProps) =>
    render(
        <MemoryRouter>
            <WhatsAppOrderForm {...props} />
        </MemoryRouter>,
    );

describe('WhatsAppOrderForm (presentacional)', () => {
    it('invitado: nombre, telefono, direccion, notas, captcha con action guest_order y link de login', () => {
        renderForm(base());
        expect(screen.getByLabelText('Nombre')).toBeInTheDocument();
        expect(screen.getByLabelText('Teléfono')).toBeInTheDocument();
        expect(screen.getByLabelText('Dirección de entrega')).toBeInTheDocument();
        expect(screen.getByLabelText('Notas para el pedido (opcional)')).toBeInTheDocument();
        const captcha = screen.getByTestId('captcha');
        expect(captcha).toHaveAttribute('data-sitekey', 'site-key');
        expect(captcha).toHaveAttribute('data-action', 'guest_order');
        expect(screen.getByRole('link', { name: '¿Tenés cuenta? Iniciá sesión' })).toHaveAttribute('href', '/cuenta');
    });

    it('honeypot company_website: oculto, sin tab, sin autocompletado y aria-hidden', () => {
        const { container } = renderForm(base());
        const input = container.querySelector('input[name="company_website"]') as HTMLInputElement;
        expect(input).not.toBeNull();
        expect(input.tabIndex).toBe(-1);
        expect(input.getAttribute('autocomplete')).toBe('off');
        expect(input.closest('[aria-hidden="true"]')).not.toBeNull();
        // Ni label accesible ni visible para el usuario.
        expect(screen.queryByLabelText(/company/i)).toBeNull();
    });

    it('escribir en el honeypot notifica el cambio (los bots lo llenan)', async () => {
        const onChange = vi.fn();
        const { container } = renderForm(base({ onChange }));
        const input = container.querySelector('input[name="company_website"]') as HTMLInputElement;
        await userEvent.type(input, 'x');
        expect(onChange).toHaveBeenCalledWith('companyWebsite', 'x');
    });

    it('escribir en un campo llama onChange(campo, valor)', async () => {
        const onChange = vi.fn();
        renderForm(base({ onChange }));
        await userEvent.type(screen.getByLabelText('Nombre'), 'A');
        expect(onChange).toHaveBeenCalledWith('name', 'A');
    });

    it('con sesion: datos de la cuenta en solo lectura, sin campos de invitado, sin captcha ni link de login', () => {
        const { container } = renderForm(
            base({ isGuest: false, account: { name: 'Ana Perez', address: 'Calle 1, Soyapango' }, siteKey: '' }),
        );
        expect(screen.getByText('Ana Perez')).toBeInTheDocument();
        expect(screen.getByText('Calle 1, Soyapango')).toBeInTheDocument();
        expect(screen.queryByLabelText('Nombre')).toBeNull();
        expect(screen.queryByLabelText('Teléfono')).toBeNull();
        expect(screen.queryByTestId('captcha')).toBeNull();
        expect(container.querySelector('input[name="company_website"]')).toBeNull();
        expect(screen.queryByRole('link', { name: '¿Tenés cuenta? Iniciá sesión' })).toBeNull();
        expect(screen.getByLabelText('Notas para el pedido (opcional)')).toBeInTheDocument();
    });

    it('muestra errores por campo y el error general con role=alert', () => {
        renderForm(base({ fieldErrors: { phone: 'Teléfono inválido' }, error: 'Algo salió mal' }));
        expect(screen.getByText('Teléfono inválido')).toBeInTheDocument();
        expect(screen.getByRole('alert')).toHaveTextContent('Algo salió mal');
    });

    it('muestra el aviso de degradado con role=status', () => {
        renderForm(base({ notice: 'Te llevamos a WhatsApp' }));
        expect(screen.getByRole('status')).toHaveTextContent('Te llevamos a WhatsApp');
    });

    it('submit llama onSubmit; deshabilitado y con texto "Enviando" mientras corre', async () => {
        const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
        const { rerender } = renderForm(base({ onSubmit }));
        await userEvent.click(screen.getByRole('button', { name: 'Enviar por WhatsApp' }));
        expect(onSubmit).toHaveBeenCalledTimes(1);

        rerender(
            <MemoryRouter>
                <WhatsAppOrderForm {...base({ onSubmit, submitting: true })} />
            </MemoryRouter>,
        );
        expect(screen.getByRole('button', { name: 'Enviando…' })).toBeDisabled();
    });

    it('cancelar llama onCancel', async () => {
        const onCancel = vi.fn();
        renderForm(base({ onCancel }));
        await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        expect(onCancel).toHaveBeenCalledTimes(1);
    });
});
