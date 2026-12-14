import { supabase } from '../config/supabaseClient';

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

        query = query.is('deleted_at', null).order('created_at', { ascending: false });

        const from = (page - 1) * limit;
        const to = from + limit - 1;

        const { data, error, count } = await query.range(from, to);

        if (error) throw error;
        return { data: data || [], total: count ?? 0 };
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
    }
};
