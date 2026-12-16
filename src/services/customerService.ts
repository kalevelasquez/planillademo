import { supabase } from '../config/supabaseClient';
import { isUuid } from '../utils/uuid';

export interface Customer {
    id: string;
    tenant_id: string;
    assigned_seller_id: string | null;
    business_name: string;
    contact_name: string | null;
    phone: string | null;
    address?: string | null;
    department?: string | null;
    municipality?: string | null;
    identification_number?: string | null;
    internal_code?: string | null;
    notes?: string | null;
    status: 'activo' | 'inactivo';
    price_type: 'empleado' | 'cliente' | 'mayoreo';
    /** 'whatsapp' = invitado creado por "Pedir por WhatsApp" (sin cuenta); null/ausente = cliente normal. */
    source?: 'whatsapp' | null;
    /** Email de contacto (minusculas, sin espacios). Con cuenta de tienda confirmada, permite el auto-vinculo. */
    email?: string | null;
    /** Cuenta de tienda vinculada (solo lectura: la fija el servidor, nunca el formulario). */
    auth_user_id?: string | null;
    /** Cuando se vinculo la cuenta de tienda con esta ficha (solo lectura). */
    linked_at?: string | null;
    created_at: string;
    deleted_at: string | null;
    seller?: {
        full_name: string;
    } | null;
}

export type CreateCustomerDTO = Omit<Customer, 'id' | 'created_at' | 'deleted_at' | 'seller' | 'status' | 'source' | 'auth_user_id' | 'linked_at'> & { status?: string };
export type UpdateCustomerDTO = Partial<CreateCustomerDTO>;

export interface CustomerFilters {
    status?: string;
    price_type?: string;
    department?: string;
    /** true => excluye invitados de WhatsApp (`source IS NULL`). Opt-in: solo el listado de Clientes lo activa. */
    hideGuests?: boolean;
    /** true => solo clientes sin vendedor (`assigned_seller_id IS NULL`). Lo usa "Asignar en grupo" del listado. */
    unassigned?: boolean;
}

/** Conteos globales de los chips del listado (ignoran busqueda y pagina). */
export interface CustomerCounts {
    all: number;
    mayoreo: number;
    cliente: number;
    empleado: number;
    inactive: number;
    /** Activos, no invitados, sin vendedor (independiente del toggle de invitados). */
    unassigned: number;
    /** Activos y no invitados: el universo al que aplica "sin vendedor". */
    eligible: number;
}

export interface GetCustomersResult {
    data: Customer[];
    total: number; // total de registros que coinciden con el filtro
}

export const PAGE_SIZE = 20;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Error de validacion del email del cliente (`code: 'invalid_email'`). */
export class InvalidCustomerEmailError extends Error {
    readonly code = 'invalid_email';
    constructor() {
        super('invalid_email');
        this.name = 'InvalidCustomerEmailError';
    }
}

/** lower(trim()); vacio/ausente -> null (coincide con la comparacion del auto-vinculo en SQL). */
export const normalizeCustomerEmail = (raw: string | null | undefined): string | null => {
    const v = (raw ?? '').trim().toLowerCase();
    return v === '' ? null : v;
};

export const isValidCustomerEmail = (raw: string): boolean => EMAIL_RE.test(raw.trim());

/**
 * Normaliza el email de un DTO. `undefined` = no tocar la columna; si trae valor, debe ser valido.
 */
const resolveEmail = (raw: string | null | undefined): string | null | undefined => {
    if (raw === undefined) return undefined;
    const email = normalizeCustomerEmail(raw);
    if (email !== null && !isValidCustomerEmail(email)) throw new InvalidCustomerEmailError();
    return email;
};

// ---------------------------------------------------------------------------
// Vinculo manual cliente <-> cuenta de tienda (S4). La autorizacion real vive en el servidor
// (admin/supervisor del tenant); la UI solo oculta los botones.
// ---------------------------------------------------------------------------

const LINK_ERROR_CODES = ['CL001', 'CL002', 'CL003', 'CL004', 'CL005', 'CL006', 'CL007', 'CL008'];

/** Codigo SQLSTATE del RPC (CL001..CL008, 42501) -> clave i18n `customers.link.errors.*`. */
export const linkErrorKey = (code: string | undefined | null): string => {
    if (code && LINK_ERROR_CODES.includes(code)) return `customers.link.errors.${code}`;
    if (code === '42501') return 'customers.link.errors.forbidden';
    return 'customers.link.errors.unknown';
};

/** Error de un RPC de vinculo, con la clave i18n lista para mostrar. */
export class CustomerLinkError extends Error {
    readonly code: string;
    readonly i18nKey: string;
    constructor(code: string, message?: string) {
        super(message ?? code);
        this.code = code;
        this.name = 'CustomerLinkError';
        this.i18nKey = linkErrorKey(code);
    }
}

export interface CustomerLinkPreview {
    accountFound: boolean;
    accountConfirmed: boolean;
    accountIsStaff: boolean;
    accountAlreadyLinked: boolean;
    /** Pedidos de la ficha que la cuenta pasara a ver. */
    ordersToExpose: number;
    /** Pedidos de la fila auto-creada de la tienda que se moveran a la ficha. */
    storeOrdersToMove: number;
}

const firstRow = <T,>(data: T | T[] | null): T | null => (Array.isArray(data) ? (data[0] ?? null) : data);

const requireLinkEmail = (raw: string): string => {
    const email = normalizeCustomerEmail(raw);
    if (email === null || !isValidCustomerEmail(email)) throw new InvalidCustomerEmailError();
    return email;
};

export const customerService = {
    /**
     * Obtiene la lista de clientes con paginación y búsqueda.
     * Devuelve los datos de la página + el total de registros para el cálculo de páginas.
     * El filtro por tenant_id se aplica automáticamente por RLS.
     */
    async getCustomers(
        page: number = 1,
        searchQuery: string = '',
        filters?: CustomerFilters,
        limit: number = PAGE_SIZE
    ): Promise<GetCustomersResult> {
        let query = supabase
            .from('customers')
            .select('*, seller:user_profiles!customers_assigned_seller_id_fkey(full_name)', { count: 'exact' });

        if (searchQuery.trim()) {
            const term = `%${searchQuery.trim()}%`;
            query = query.or(`business_name.ilike.${term},contact_name.ilike.${term},department.ilike.${term},municipality.ilike.${term},identification_number.ilike.${term},internal_code.ilike.${term},phone.ilike.${term},address.ilike.${term}`);
        }

        if (filters?.status) {
            query = query.eq('status', filters.status);
        }
        if (filters?.price_type) {
            query = query.eq('price_type', filters.price_type);
        }
        if (filters?.department) {
            query = query.ilike('department', `%${filters.department}%`);
        }

        if (filters?.hideGuests) {
            query = query.is('source', null);
        }
        if (filters?.unassigned) {
            query = query.is('assigned_seller_id', null);
        }

        query = query.is('deleted_at', null).order('created_at', { ascending: false });

        const from = (page - 1) * limit;
        const to = from + limit - 1;

        const { data, error, count } = await query.range(from, to);

        if (error) throw error;
        return { data: data || [], total: count ?? 0 };
    },

    /**
     * Conteos globales de los chips (R4b): 7 head counts en paralelo (sin traer filas: no choca con el tope de 1000).
     * Todos/precios/inactivos respetan `hideGuests`; "sin vendedor" y "elegibles" siempre excluyen invitados e
     * inactivos (es lo que el envio en grupo puede arreglar). Los borrados nunca cuentan.
     */
    async getCustomerCounts({ hideGuests }: { hideGuests: boolean }): Promise<CustomerCounts> {
        const headQuery = () => supabase.from('customers').select('id', { count: 'exact', head: true }).is('deleted_at', null);
        type HeadQuery = ReturnType<typeof headQuery>;
        const base = (extra?: (q: HeadQuery) => HeadQuery, opts: { guests: boolean } = { guests: !hideGuests }): HeadQuery => {
            const q = opts.guests ? headQuery() : headQuery().is('source', null);
            return extra ? extra(q) : q;
        };
        const run = async (q: PromiseLike<{ count: number | null; error: unknown }>): Promise<number> => {
            const { count, error } = await q;
            if (error) throw error;
            return count ?? 0;
        };
        const noGuests = { guests: false };
        const [all, mayoreo, cliente, empleado, inactive, unassigned, eligible] = await Promise.all([
            run(base()),
            run(base((q) => q.eq('price_type', 'mayoreo'))),
            run(base((q) => q.eq('price_type', 'cliente'))),
            run(base((q) => q.eq('price_type', 'empleado'))),
            run(base((q) => q.eq('status', 'inactivo'))),
            run(base((q) => q.eq('status', 'activo').is('assigned_seller_id', null), noGuests)),
            run(base((q) => q.eq('status', 'activo'), noGuests)),
        ]);
        return { all, mayoreo, cliente, empleado, inactive, unassigned, eligible };
    },

    /**
     * Perfil del cliente: una ficha por id (con el vendedor). `null` = no existe, esta borrada, o RLS no la deja ver
     * (sin revelar existencia). Un id mal formado devuelve `null` sin consultar (evita el 22P02 de Postgres).
     */
    async getCustomerById(id: string): Promise<Customer | null> {
        if (!isUuid(id)) return null;
        const { data, error } = await supabase
            .from('customers')
            .select('*, seller:user_profiles!customers_assigned_seller_id_fkey(full_name)')
            .eq('id', id)
            .is('deleted_at', null)
            .maybeSingle();
        if (error) throw error;
        return (data as Customer | null) ?? null;
    },

    /**
     * Crea un nuevo cliente.
     */
    async createCustomer(customerData: CreateCustomerDTO): Promise<Customer> {
        const email = resolveEmail(customerData.email);
        const payload = email === undefined ? customerData : { ...customerData, email };
        const { data, error } = await supabase
            .from('customers')
            .insert([payload])
            .select()
            .single();

        if (error) throw error;
        return data;
    },

    /**
     * Actualiza el vendedor asignado a un cliente.
     */
    async updateCustomerSeller(customerId: string, sellerId: string | null): Promise<void> {
        const { error } = await supabase
            .from('customers')
            .update({ assigned_seller_id: sellerId })
            .eq('id', customerId);

        if (error) throw error;
    },

    /**
     * Actualiza la información completa de un cliente.
     */
    async updateCustomer(customerId: string, customerData: UpdateCustomerDTO): Promise<Customer> {
        const email = resolveEmail(customerData.email);

        // Limpieza estricta de datos para evitar errores de tipo en DB (como objetos o arrays mal formados)
        const cleanData = {
            business_name: customerData.business_name,
            contact_name: customerData.contact_name,
            phone: customerData.phone,
            address: customerData.address,
            department: customerData.department,
            municipality: customerData.municipality,
            identification_number: customerData.identification_number,
            internal_code: customerData.internal_code,
            notes: customerData.notes,
            status: customerData.status,
            price_type: customerData.price_type,
            assigned_seller_id: customerData.assigned_seller_id,
            email,
        };

        // Eliminar undefined para que Supabase no intente actualizarlos a literal 'undefined'
        Object.keys(cleanData).forEach(key =>
            (cleanData as any)[key] === undefined && delete (cleanData as any)[key]
        );

        const { data, error } = await supabase
            .from('customers')
            .update(cleanData)
            .eq('id', customerId)
            .select()
            .single();

        if (error) throw error;
        return data;
    },

    /** Vista previa del vinculo manual: que cuenta hay detras del email y cuantos pedidos quedarian visibles. */
    async previewLink(customerId: string, email: string): Promise<CustomerLinkPreview> {
        const { data, error } = await supabase.rpc('admin_preview_customer_link', {
            p_customer_id: customerId,
            p_email: requireLinkEmail(email),
        });
        if (error) throw new CustomerLinkError(error.code, error.message);
        const r = firstRow<Record<string, unknown>>(data);
        return {
            accountFound: Boolean(r?.account_found),
            accountConfirmed: Boolean(r?.account_confirmed),
            accountIsStaff: Boolean(r?.account_is_staff),
            accountAlreadyLinked: Boolean(r?.account_already_linked),
            ordersToExpose: Number(r?.orders_to_expose ?? 0),
            storeOrdersToMove: Number(r?.store_orders_to_move ?? 0),
        };
    },

    /** Vincula la ficha con la cuenta de tienda confirmada de ese email (solo admin/supervisor). */
    async linkStoreAccount(customerId: string, email: string): Promise<{ result: string; movedOrders: number }> {
        const { data, error } = await supabase.rpc('admin_link_customer_to_store_account', {
            p_customer_id: customerId,
            p_email: requireLinkEmail(email),
        });
        if (error) throw new CustomerLinkError(error.code, error.message);
        const r = firstRow<{ result?: string; moved_orders?: number }>(data);
        return { result: r?.result ?? 'linked', movedOrders: Number(r?.moved_orders ?? 0) };
    },

    /** Desvincula la cuenta de tienda de la ficha (solo admin/supervisor). */
    async unlinkStoreAccount(customerId: string): Promise<void> {
        const { error } = await supabase.rpc('admin_unlink_customer_store_account', { p_customer_id: customerId });
        if (error) throw new CustomerLinkError(error.code, error.message);
    },
};
