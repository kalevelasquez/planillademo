import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({
    profile: { current: null as unknown },
    get: vi.fn(),
    set: vi.fn(),
    getUnit: vi.fn(),
    toast: vi.fn(),
    fetchDispatchers: vi.fn(),
}));

vi.mock('../../../store/authStore', () => ({
    useAuthStore: () => ({ profile: mocks.profile.current }),
}));
vi.mock('../../../store/dispatcherStore', () => ({
    useDispatcherStore: () => ({
        dispatchers: [],
        isLoading: false,
        fetchDispatchers: mocks.fetchDispatchers,
        addDispatcher: vi.fn(),
        editDispatcher: vi.fn(),
        removeDispatcher: vi.fn(),
    }),
}));
vi.mock('../../../context/ToastContext', () => ({
    useToast: () => ({ showToast: mocks.toast }),
}));
vi.mock('../../../services/tenantSaleUnitService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../services/tenantSaleUnitService')>()),
    getTenantSaleUnit: mocks.getUnit,
    setTenantSaleUnit: vi.fn(),
}));
vi.mock('../../../services/storeConfigService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../services/storeConfigService')>()),
    getStoreWhatsapp: mocks.get,
    setStoreWhatsapp: mocks.set,
}));

import { SettingsView } from './SettingsView';
import { StoreConfigError } from '../../../services/storeConfigService';

const admin = { tenant_id: 't1', roles: ['admin'], role: 'admin' };
const seller = { tenant_id: 't1', roles: ['vendedor'], role: 'vendedor' };

beforeEach(() => {
    vi.clearAllMocks();
    mocks.profile.current = admin;
    mocks.get.mockResolvedValue('50377772397');
    mocks.getUnit.mockResolvedValue('unidad');
});

describe('SettingsView - unidad de venta por defecto (2b)', () => {
    it('admin ve la seccion con la unidad actual', async () => {
        render(<SettingsView />);
        expect(await screen.findByLabelText('Unidad de venta por defecto')).toHaveValue('unidad');
    });

    it('Non-admin: no ve la seccion ni consulta la unidad', async () => {
        mocks.profile.current = seller;
        render(<SettingsView />);
        expect(screen.getByText('Despachadores')).toBeInTheDocument();
        expect(screen.queryByLabelText('Unidad de venta por defecto')).not.toBeInTheDocument();
        expect(mocks.getUnit).not.toHaveBeenCalled();
    });
});

describe('SettingsView - WhatsApp de la tienda (E4.1)', () => {
    it('solo admin: un usuario sin rol admin NO ve la seccion ni consulta el numero', async () => {
        mocks.profile.current = seller;
        render(<SettingsView />);
        expect(screen.getByText('Despachadores')).toBeInTheDocument();
        expect(screen.queryByText('WhatsApp de la tienda')).not.toBeInTheDocument();
        expect(screen.queryByText('Tienda en línea')).not.toBeInTheDocument();
        expect(mocks.get).not.toHaveBeenCalled();
    });

    it('admin: muestra el numero actual con mascara y la vista previa wa.me', async () => {
        render(<SettingsView />);
        expect(await screen.findByDisplayValue('7777-2397')).toBeInTheDocument();
        expect(screen.getByText('Tienda en línea')).toBeInTheDocument();
        expect(screen.getByText('https://wa.me/50377772397')).toBeInTheDocument();
    });

    it('la vista previa sigue lo que se escribe (normalizeSvPhone) y se oculta si es invalido', async () => {
        render(<SettingsView />);
        const input = await screen.findByLabelText('WhatsApp de la tienda');
        await userEvent.clear(input);
        await userEvent.type(input, '61112222');
        expect(screen.getByText('https://wa.me/50361112222')).toBeInTheDocument();
        await userEvent.clear(input);
        await userEvent.type(input, '5111');
        expect(screen.queryByText(/https:\/\/wa\.me\//)).not.toBeInTheDocument();
    });

    it('Guardar llama set con el valor del input y avisa', async () => {
        mocks.set.mockResolvedValue('50361112222');
        render(<SettingsView />);
        const input = await screen.findByLabelText('WhatsApp de la tienda');
        await userEvent.clear(input);
        await userEvent.type(input, '61112222');
        await userEvent.click(screen.getByRole('button', { name: 'Guardar número' }));
        await waitFor(() => expect(mocks.set).toHaveBeenCalledWith('6111-2222'));
        expect(mocks.toast).toHaveBeenCalledWith('Número guardado', 'success');
    });

    it('numero invalido: NO llama al servicio y muestra el error de validacion', async () => {
        render(<SettingsView />);
        const input = await screen.findByLabelText('WhatsApp de la tienda');
        await userEvent.clear(input);
        await userEvent.type(input, '123');
        await userEvent.click(screen.getByRole('button', { name: 'Guardar número' }));
        expect(mocks.set).not.toHaveBeenCalled();
        expect(screen.getByText('Ingresá un número válido de 8 dígitos (empieza con 2, 6 o 7).')).toBeInTheDocument();
    });

    it('Quitar envia null, limpia el campo y avisa (la tienda oculta el boton)', async () => {
        mocks.set.mockResolvedValue(null);
        render(<SettingsView />);
        await screen.findByDisplayValue('7777-2397');
        await userEvent.click(screen.getByRole('button', { name: 'Quitar número' }));
        await waitFor(() => expect(mocks.set).toHaveBeenCalledWith(null));
        expect(screen.getByLabelText('WhatsApp de la tienda')).toHaveValue('');
        expect(mocks.toast).toHaveBeenCalledWith('Número quitado', 'success');
    });

    it('sin numero guardado: Quitar esta deshabilitado', async () => {
        mocks.get.mockResolvedValue(null);
        render(<SettingsView />);
        await screen.findByLabelText('WhatsApp de la tienda');
        await waitFor(() => expect(screen.getByRole('button', { name: 'Quitar número' })).toBeDisabled());
    });

    it('SC001 del servidor => mensaje de numero invalido (toast error)', async () => {
        mocks.set.mockRejectedValue(new StoreConfigError('settings.storeWhatsapp.invalid'));
        render(<SettingsView />);
        const input = await screen.findByLabelText('WhatsApp de la tienda');
        await userEvent.clear(input);
        await userEvent.type(input, '61112222');
        await userEvent.click(screen.getByRole('button', { name: 'Guardar número' }));
        await waitFor(() =>
            expect(mocks.toast).toHaveBeenCalledWith('Ingresá un número válido de 8 dígitos (empieza con 2, 6 o 7).', 'error'),
        );
    });

    it('42501 al guardar => mensaje de solo administrador', async () => {
        mocks.set.mockRejectedValue(new StoreConfigError('settings.storeWhatsapp.adminOnly'));
        render(<SettingsView />);
        const input = await screen.findByLabelText('WhatsApp de la tienda');
        await userEvent.clear(input);
        await userEvent.type(input, '61112222');
        await userEvent.click(screen.getByRole('button', { name: 'Guardar número' }));
        await waitFor(() =>
            expect(mocks.toast).toHaveBeenCalledWith('Solo un administrador puede cambiar este número.', 'error'),
        );
    });

    it('42501 al leer => muestra el aviso de solo administrador en lugar del formulario', async () => {
        mocks.get.mockRejectedValue(new StoreConfigError('settings.storeWhatsapp.adminOnly'));
        render(<SettingsView />);
        expect(await screen.findByText('Solo un administrador puede cambiar este número.')).toBeInTheDocument();
        expect(screen.queryByLabelText('WhatsApp de la tienda')).not.toBeInTheDocument();
    });
});
