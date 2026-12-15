import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

vi.mock('react-i18next', async () => (await import('../dispatch/dispatchTestUtils')).i18nMock());

vi.mock('../../../store/planillaEmpleadosStore', () => ({ usePlanillaEmpleadosStore: vi.fn() }));
vi.mock('../../../hooks/usePermission', () => ({ usePermission: vi.fn() }));
vi.mock('../../../hooks/useMediaQuery', () => ({ useMediaQuery: vi.fn() }));
vi.mock('../../../store/departamentosStore', () => ({ useDepartamentosStore: vi.fn() }));
vi.mock('../../../store/quincenasStore', () => ({ useQuincenasStore: vi.fn() }));
vi.mock('../../../store/authStore', () => ({ useAuthStore: vi.fn() }));
vi.mock('./empleados/useEmpleadosResumen', () => ({ useEmpleadosResumen: vi.fn() }));
vi.mock('./components/ImportarEmpleadosModal', () => ({ ImportarEmpleadosModal: () => <div data-testid="importar-modal" /> }));
vi.mock('./components/AnticipoModal', () => ({
    AnticipoModal: (p: { empleadoInicial?: { nombre_completo: string }; empleados: unknown[]; onSaved: (a: unknown) => void; onClose: () => void }) => (
        <div data-testid="anticipo-modal">
            <span>{p.empleadoInicial?.nombre_completo}</span>
            <span>{`n=${p.empleados.length}`}</span>
            <button onClick={() => p.onSaved({})}>anticipo-guardado</button>
        </div>
    ),
}));
vi.mock('./empleados/DarDeBajaModal', () => ({
    DarDeBajaModal: (p: { empleado: { nombre_completo: string }; onDone: () => void; onClose: () => void }) => (
        <div data-testid="baja-modal">
            <span>{p.empleado.nombre_completo}</span>
            <button onClick={p.onDone}>baja-hecha</button>
        </div>
    ),
}));

import { EmpleadosListView } from './EmpleadosListView';
import { usePlanillaEmpleadosStore } from '../../../store/planillaEmpleadosStore';
import { usePermission } from '../../../hooks/usePermission';
import { useMediaQuery } from '../../../hooks/useMediaQuery';
import { useDepartamentosStore } from '../../../store/departamentosStore';
import { useQuincenasStore } from '../../../store/quincenasStore';
import { useAuthStore } from '../../../store/authStore';
import { useEmpleadosResumen } from './empleados/useEmpleadosResumen';
import { SIN_DEPARTAMENTO } from '../../../utils/departamentoFiltro';
import type { Empleado } from '../../../services/planillaEmpleadosService';
import type { Permission } from '../../../services/permissionService';

const mockedStore = vi.mocked(usePlanillaEmpleadosStore);
const mockedPermission = vi.mocked(usePermission);
const mockedMedia = vi.mocked(useMediaQuery);
const mockedDeptos = vi.mocked(useDepartamentosStore);
const mockedQuincenas = vi.mocked(useQuincenasStore);
const mockedAuth = vi.mocked(useAuthStore);
const mockedResumen = vi.mocked(useEmpleadosResumen);

const makeEmpleado = (o: Partial<Empleado> = {}): Empleado => ({
    id: 'e1', tenant_id: 't1', codigo: 'EMP-2026-001', codigo_empleado_manual: null, nombre_completo: 'Ana López',
    cargo: 'Operaria', departamento: 'Ventas', fecha_ingreso: '2026-01-01', sueldo_mensual: 1500, estado: 'activo',
    foto_url: null, deleted_at: null, created_at: '2026-01-01T00:00:00Z', ...o,
} as Empleado);

const makePermission = (o: Partial<Permission> = {}): Permission => ({
    resource: 'planilla_empleados', can_view: true, can_create: true, can_edit: true, can_delete: true,
    can_export: true, can_approve: true, view_scope: 'all', edit_scope: 'all', delete_scope: 'all', ...o,
});

const CATALOGO = [{ nombre: 'Bodega 4', color_key: 'blue' }, { nombre: 'Ventas', color_key: 'amber' }];
const RESUMEN_CHIPS = { todos: 5, porDepartamento: { 'Bodega 4': 2, Ventas: 3 }, sinDepartamento: 1 };

let storeState: Record<string, unknown>;
const reload = vi.fn();

function setup(o: {
    store?: Record<string, unknown>; roles?: string[]; permission?: Partial<Permission>; desktop?: boolean;
    resumen?: Record<string, unknown>; catalogoPendiente?: boolean;
} = {}) {
    storeState = {
        empleados: [makeEmpleado()], isLoading: false, error: null, hasMore: false, page: 1, totalCount: 1, totalPages: 1,
        searchQuery: '', filters: { estado: 'activo' },
        fetchEmpleados: vi.fn(), fetchPage: vi.fn(), ...o.store,
    };
    mockedStore.mockImplementation(((selector: (s: typeof storeState) => unknown) => selector(storeState)) as never);
    mockedPermission.mockReturnValue(makePermission(o.permission));
    mockedMedia.mockReturnValue(o.desktop ?? true);
    mockedDeptos.mockReturnValue(o.catalogoPendiente
        ? { departamentos: [], fetchDepartamentos: vi.fn(() => new Promise(() => {})) } as never
        : { departamentos: CATALOGO, fetchDepartamentos: vi.fn() } as never);
    mockedQuincenas.mockReturnValue({ quincenas: [{ id: 'q1', estado: 'en_proceso', fecha_inicio: '2026-12-01', fecha_fin: '2026-12-15' }] } as never);
    mockedAuth.mockReturnValue({ profile: { id: 'u1', roles: o.roles ?? ['admin'] } } as never);
    mockedResumen.mockReturnValue({
        resumen: { enPlanilla: 5, fueraDePlanilla: 0, nuevosMes: 1, departamentosActivos: ['Ventas'], chips: RESUMEN_CHIPS },
        anticipos: { saldoTotal: 160, empleados: 1, cuotaPorEmpleado: new Map([['e1', 50]]) },
        resumenError: false, anticiposError: false, isLoading: false, reload, ...o.resumen,
    } as never);

    const Where = () => <span data-testid="where">{useLocation().pathname}</span>;
    render(
        <MemoryRouter initialEntries={['/planilla/empleados']}>
            <Where />
            <Routes>
                <Route path="/planilla/empleados" element={<EmpleadosListView />} />
                <Route path="*" element={<div>otra-pagina</div>} />
            </Routes>
        </MemoryRouter>
    );
    return storeState as { fetchEmpleados: ReturnType<typeof vi.fn>; fetchPage: ReturnType<typeof vi.fn> };
}

const fetchCalls = () => (storeState.fetchEmpleados as ReturnType<typeof vi.fn>).mock.calls;
const lastFetch = () => fetchCalls()[fetchCalls().length - 1];
const openMenu = () => fireEvent.click(screen.getByRole('button', { name: 'empleados.lista.menu.trigger|nombre=Ana López' }));
const pick = (key: string) => fireEvent.click(screen.getByRole('menuitem', { name: `empleados.lista.menu.${key}` }));

beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.scrollIntoView = vi.fn(); // jsdom no lo implementa (paginacion desktop)
});

describe('EmpleadosListView — header (PEL Route-owned header)', () => {
    it('un solo H1 con eyebrow y descripcion, y las dos acciones cuando hay can_create', () => {
        setup();
        expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
        expect(screen.getByRole('heading', { level: 1, name: 'empleados.lista.titulo' })).toBeInTheDocument();
        expect(screen.getByText('empleados.lista.eyebrow')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /empleados\.importacion_action_abrir/ })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /empleados\.new_employee/ })).toBeInTheDocument();
    });

    it('sin can_create no aparece ninguna de las dos acciones', () => {
        setup({ permission: { can_create: false } });
        expect(screen.queryByRole('button', { name: /empleados\.importacion_action_abrir/ })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /empleados\.new_employee/ })).not.toBeInTheDocument();
    });

    it('"Nuevo empleado" navega al alta e "Importar" abre el modal de importacion', () => {
        setup();
        fireEvent.click(screen.getByRole('button', { name: /empleados\.importacion_action_abrir/ }));
        expect(screen.getByTestId('importar-modal')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /empleados\.new_employee/ }));
        expect(screen.getByTestId('where')).toHaveTextContent('/planilla/empleados/nuevo');
    });
});

describe('EmpleadosListView — KPIs y filas', () => {
    it('renderiza los KPIs con los datos del hook de resumen', () => {
        setup();
        const enPlanilla = within(screen.getByRole('group', { name: 'empleados.lista.kpis.en_planilla' }));
        expect(enPlanilla.getByText('5')).toBeInTheDocument();
        expect(within(screen.getByRole('group', { name: 'empleados.lista.kpis.anticipos_activos' })).getByText('$160.00')).toBeInTheDocument();
    });

    it('el hook de resumen recibe el catalogo y el Estado vigente', () => {
        setup();
        expect(mockedResumen).toHaveBeenCalledWith(expect.objectContaining({ catalogo: ['Bodega 4', 'Ventas'], estado: 'activo' }));
    });

    it('cada fila muestra datos del empleado y su linea de anticipo con la cuota del resumen', () => {
        setup();
        expect(screen.getByText('Ana López')).toBeInTheDocument();
        expect(screen.getByText('Operaria')).toBeInTheDocument();
        expect(screen.getByText('$1,500.00')).toBeInTheDocument();
        expect(screen.getByText('empleados.lista.fila.anticipo_activo|monto=$50.00')).toBeInTheDocument();
    });

    it('si fallan los anticipos las filas no muestran linea de anticipo', () => {
        setup({ resumen: { anticipos: null, anticiposError: true } });
        expect(screen.queryByText(/anticipo_activo/)).not.toBeInTheDocument();
    });

    it('click en la fila abre el perfil', () => {
        setup();
        fireEvent.click(screen.getByText('Ana López'));
        expect(screen.getByTestId('where')).toHaveTextContent('/planilla/empleados/e1');
    });
});

describe('EmpleadosListView — filtros y persistencia (PEL Filters)', () => {
    it('al montar pide la pagina 1 con el estado guardado en el store (por defecto activo)', async () => {
        setup();
        await waitFor(() => expect(fetchCalls().length).toBeGreaterThan(0));
        expect(fetchCalls()[0]).toEqual([1, '', { estado: 'activo' }]);
    });

    it('busqueda y filtros guardados sobreviven al volver del perfil: se inicializan desde el store', async () => {
        setup({ store: { searchQuery: 'ana', filters: { estado: 'inactivo', departamento: 'Ventas' } } });
        expect(screen.getByPlaceholderText('empleados.lista.filtros.buscar')).toHaveValue('ana');
        expect(screen.getByRole('combobox', { name: 'empleados.lista.filtros.estado' })).toHaveValue('inactivo');
        expect(screen.getByRole('button', { name: /Ventas/ })).toHaveAttribute('aria-pressed', 'true');
        await waitFor(() => expect(fetchCalls().length).toBeGreaterThan(0));
        expect(fetchCalls()[0]).toEqual([1, 'ana', { estado: 'inactivo', departamento: 'Ventas' }]);
    });

    it('un estado undefined en el store se muestra como Todos', () => {
        setup({ store: { filters: { estado: undefined } } });
        expect(screen.getByRole('combobox', { name: 'empleados.lista.filtros.estado' })).toHaveValue('todos');
    });

    it('elegir el chip de un departamento vuelve a pedir la pagina 1 con ese departamento', async () => {
        setup();
        fireEvent.click(screen.getByRole('button', { name: /Bodega 4/ }));
        await waitFor(() => expect(lastFetch()).toEqual([1, '', { estado: 'activo', departamento: 'Bodega 4' }]));
    });

    it('el chip "Sin departamento" pide con el valor interno y el catalogo', async () => {
        setup();
        fireEvent.click(screen.getByRole('button', { name: /empleados\.lista\.filtros\.sin_departamento/ }));
        await waitFor(() => expect(lastFetch()).toEqual([1, '', {
            estado: 'activo', departamento: SIN_DEPARTAMENTO, catalogoDepartamentos: ['Bodega 4', 'Ventas'],
        }]));
    });

    it('con "Sin departamento" persistido y el catalogo aun sin cargar no pide una lista sin filtrar', async () => {
        setup({ catalogoPendiente: true, store: { filters: { estado: 'activo', departamento: SIN_DEPARTAMENTO } } });
        await new Promise((r) => setTimeout(r, 50));
        expect(fetchCalls()).toHaveLength(0);
    });

    it('con un departamento normal persistido no espera al catalogo', async () => {
        setup({ catalogoPendiente: true, store: { filters: { estado: 'activo', departamento: 'Ventas' } } });
        await waitFor(() => expect(lastFetch()).toEqual([1, '', { estado: 'activo', departamento: 'Ventas' }]));
    });

    it('con "Sin departamento" persistido, al cargar el catalogo pide con el catalogo', async () => {
        setup({ store: { filters: { estado: 'activo', departamento: SIN_DEPARTAMENTO } } });
        await waitFor(() => expect(lastFetch()).toEqual([1, '', {
            estado: 'activo', departamento: SIN_DEPARTAMENTO, catalogoDepartamentos: ['Bodega 4', 'Ventas'],
        }]));
        expect(fetchCalls().every((c) => (c[2] as { catalogoDepartamentos?: string[] }).catalogoDepartamentos?.length === 2)).toBe(true);
    });

    it('cambiar el Estado a Todos pide sin estado y conserva el departamento elegido', async () => {
        setup({ store: { filters: { estado: 'activo', departamento: 'Ventas' } } });
        fireEvent.change(screen.getByRole('combobox', { name: 'empleados.lista.filtros.estado' }), { target: { value: 'todos' } });
        await waitFor(() => expect(lastFetch()).toEqual([1, '', { departamento: 'Ventas' }]));
        expect(mockedResumen).toHaveBeenLastCalledWith(expect.objectContaining({ estado: undefined }));
    });

    it('la busqueda se aplica con debounce y viaja junto a los filtros', async () => {
        setup();
        fireEvent.change(screen.getByPlaceholderText('empleados.lista.filtros.buscar'), { target: { value: 'ana' } });
        await waitFor(() => expect(lastFetch()).toEqual([1, 'ana', { estado: 'activo' }]));
    });
});

describe('EmpleadosListView — acciones de fila (PEL Row actions)', () => {
    it('Ver perfil navega al perfil sin pasar por el click de fila', () => {
        setup();
        openMenu();
        pick('ver_perfil');
        expect(screen.getByTestId('where')).toHaveTextContent('/planilla/empleados/e1');
    });

    it('Editar datos tambien lleva al perfil', () => {
        setup();
        openMenu();
        pick('editar_datos');
        expect(screen.getByTestId('where')).toHaveTextContent('/planilla/empleados/e1');
    });

    it('Registrar anticipo abre el modal con ese empleado preseleccionado y como unica opcion', () => {
        setup();
        openMenu();
        pick('registrar_anticipo');
        const modal = within(screen.getByTestId('anticipo-modal'));
        expect(modal.getByText('Ana López')).toBeInTheDocument();
        expect(modal.getByText('n=1')).toBeInTheDocument();
    });

    it('al guardar el anticipo se cierra el modal y se recarga el resumen (KPI y lineas)', () => {
        setup();
        openMenu();
        pick('registrar_anticipo');
        fireEvent.click(screen.getByRole('button', { name: 'anticipo-guardado' }));
        expect(screen.queryByTestId('anticipo-modal')).not.toBeInTheDocument();
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('Registrar incidencia abre el selector; Horas extra navega a su modulo', () => {
        setup();
        openMenu();
        pick('registrar_incidencia');
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'shell.nav.horas-extras' }));
        expect(screen.getByTestId('where')).toHaveTextContent('/planilla/horas-extras');
    });

    it('desde el selector, Anticipo cierra el panel y abre el modal de anticipo del mismo empleado', () => {
        setup();
        openMenu();
        pick('registrar_incidencia');
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'shell.nav.anticipos' }));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(within(screen.getByTestId('anticipo-modal')).getByText('Ana López')).toBeInTheDocument();
    });

    it('desde el selector, Anticipos queda deshabilitado con motivo para un empleado no activo (misma regla que el menu)', () => {
        setup({ store: { empleados: [makeEmpleado({ estado: 'liquidado' })] } });
        openMenu();
        pick('registrar_incidencia');
        const boton = within(screen.getByRole('dialog')).getByRole('button', { name: /shell\.nav\.anticipos/ });
        expect(boton).toBeDisabled();
        fireEvent.click(boton);
        expect(screen.queryByTestId('anticipo-modal')).not.toBeInTheDocument();
        expect(within(boton).getByText('empleados.lista.menu.reason_no_activo')).toBeInTheDocument();
    });

    it('Dar de baja abre el modal; al terminar refresca la pagina, los KPIs y cierra', () => {
        setup();
        openMenu();
        pick('dar_de_baja');
        expect(within(screen.getByTestId('baja-modal')).getByText('Ana López')).toBeInTheDocument();
        const antes = fetchCalls().length;

        fireEvent.click(screen.getByRole('button', { name: 'baja-hecha' }));

        expect(screen.queryByTestId('baja-modal')).not.toBeInTheDocument();
        expect(reload).toHaveBeenCalledTimes(1);
        expect(fetchCalls().length).toBeGreaterThan(antes);
        expect(lastFetch()).toEqual([1, '', { estado: 'activo' }]);
    });

    it('aprobador de planilla (solo ver): solo Ver perfil habilitado; los demas items tienen motivo', () => {
        setup({ roles: ['aprobador_planilla'], permission: { can_edit: false, can_create: false } });
        openMenu();
        const habilitados = screen.getAllByRole('menuitem').filter((i) => i.getAttribute('aria-disabled') !== 'true');
        expect(habilitados.map((i) => i.textContent)).toEqual(['empleados.lista.menu.ver_perfil']);
        expect(screen.getByRole('menuitem', { name: 'empleados.lista.menu.registrar_anticipo' })).toHaveAttribute('title', 'empleados.lista.menu.reason_rol');
    });

    it('empleado inactivo: no se puede dar de baja ni registrar anticipo', () => {
        setup({ store: { empleados: [makeEmpleado({ estado: 'inactivo' })] } });
        openMenu();
        expect(screen.getByRole('menuitem', { name: 'empleados.lista.menu.dar_de_baja' })).toHaveAttribute('aria-disabled', 'true');
        expect(screen.getByRole('menuitem', { name: 'empleados.lista.menu.registrar_anticipo' })).toHaveAttribute('aria-disabled', 'true');
    });
});

describe('EmpleadosListView — estados, movil y paginacion', () => {
    it('movil: tarjetas con menu en hoja inferior y "cargar mas" cuando hay mas paginas', () => {
        setup({ desktop: false, store: { hasMore: true, totalPages: 2, totalCount: 30 } });
        expect(screen.getByText('Ana López')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'empleados.load_more' })).toBeInTheDocument();
        openMenu();
        expect(screen.getByRole('menu')).toHaveAttribute('data-presentation', 'sheet');
    });

    it('movil: "cargar mas" pide la pagina siguiente con los filtros actuales', () => {
        setup({ desktop: false, store: { hasMore: true, page: 1, totalPages: 2, totalCount: 30 } });
        fireEvent.click(screen.getByRole('button', { name: 'empleados.load_more' }));
        expect(lastFetch()).toEqual([2, '', { estado: 'activo' }]);
    });

    it('desktop: con varias paginas pagina con fetchPage', () => {
        const s = setup({ store: { page: 1, totalPages: 3, totalCount: 60 } });
        fireEvent.click(screen.getByRole('button', { name: '2' }));
        expect(s.fetchPage).toHaveBeenCalledWith(2, '', { estado: 'activo' });
    });

    it('lista vacia sin busqueda muestra el estado vacio', () => {
        setup({ store: { empleados: [], totalCount: 0 } });
        expect(screen.getByText('empleados.no_employees')).toBeInTheDocument();
    });

    it('un error de carga se distingue del vacio y permite reintentar', () => {
        setup({ store: { empleados: [], error: 'sin red' } });
        expect(screen.getByText('empleados.error_cargar')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'common.retry' }));
        expect(lastFetch()).toEqual([1, '', { estado: 'activo' }]);
    });

    it('reintentar de los KPIs llama al reload del resumen', () => {
        setup({ resumen: { resumen: null, resumenError: true } });
        fireEvent.click(screen.getByRole('button', { name: 'common.retry' }));
        expect(reload).toHaveBeenCalledTimes(1);
    });
});
