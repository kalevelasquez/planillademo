import { supabase } from './authService';
import { Logger } from '../utils/logger';
import { svDayBounds } from '../utils/svTime';

export interface DashboardKPIs {
    today: {
        orders_count: number;
        total_sales: number;
        pending_orders: number;
    };
    comparison: {
        previous_sales: number;
        sales_trend: number; // Porcentaje de cambio
        previous_orders: number;
        orders_trend: number;
    };
    top_products: Array<{
        name: string;
        quantity: number;
        total: number;
    }>;
    top_customers: Array<{
        name: string;
        total: number;
        orders_count: number;
    }>;
}

export interface SellerReportItem {
    seller_id: string;
    seller_name: string;
    orders_count: number;
    total_sales: number;
    avg_ticket: number;
}

export interface ProductReportItem {
    product_id: string;
    product_name: string;
    category: string;
    total_quantity: number;
    total_revenue: number;
    orders_count: number;
}

export interface CustomerReportItem {
    customer_id: string;
    business_name: string;
    total_orders: number;
    accumulated_amount: number;
    last_order_at: string | null;
    is_inactive: boolean;
    monthly_frequency: number;
}

export const reportService = {
    /**
     * Obtiene los KPIs del Dashboard basándose en el rol y el usuario.
     * CA1, CA2, CA4 implementados aquí.
     */
    async getDashboardStats(
        tenantId: string,
        userId: string,
        roles: string[]
    ): Promise<DashboardKPIs> {
        // Fechas para filtros
        const now = new Date();
        const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
        const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).toISOString();

        const yesterday = new Date(now);
        yesterday.setDate(yesterday.getDate() - 1);
        const startOfYesterday = new Date(yesterday.getFullYear(), yesterday.getMonth(), yesterday.getDate()).toISOString();
        const endOfYesterday = new Date(yesterday.getFullYear(), yesterday.getMonth(), yesterday.getDate(), 23, 59, 59, 999).toISOString();

        const { data, error } = await supabase.rpc('get_dashboard_metrics', {
            p_tenant_id: tenantId,
            p_user_id: userId,
            p_roles: roles,
            p_start_today: startOfToday,
            p_end_today: endOfToday,
            p_start_yesterday: startOfYesterday,
            p_end_yesterday: endOfYesterday
        });

        if (error) {
            Logger.error('Error en RPC get_dashboard_metrics', { tenantId, userId, roles }, error);
            throw error;
        }

        return data as DashboardKPIs;
    },

    /**
     * Inicio, "Hoy": total y pedidos del dia SV en curso. Usa `get_dashboard_metrics` con limites de dia SV
     * (UTC-6, ver `svDayBounds`) y solo lee `today`; el resto de la respuesta (Top 5) se descarta.
     */
    async getTodaySales(
        tenantId: string,
        userId: string,
        roles: string[],
        now: Date
    ): Promise<{ total: number; orders: number }> {
        const today = svDayBounds(now, 0);
        const yesterday = svDayBounds(now, 1);
        const { data, error } = await supabase.rpc('get_dashboard_metrics', {
            p_tenant_id: tenantId,
            p_user_id: userId,
            p_roles: roles,
            p_start_today: today.start,
            p_end_today: today.end,
            p_start_yesterday: yesterday.start,
            p_end_yesterday: yesterday.end
        });

        if (error) {
            Logger.error('Error en RPC get_dashboard_metrics (hoy)', { tenantId, userId, roles }, error);
            throw error;
        }

        const kpis = data as DashboardKPIs;
        return { total: kpis.today.total_sales, orders: kpis.today.orders_count };
    },

    /**
     * Obtiene la tendencia de ventas comparativa por período (US-REP-02).
     * CA1, CA2 implementados con alineación temporal.
     *
     * LIMITACION CONOCIDA (se corrige en R6b): la RPC `get_sales_trend` ancla la ventana en `CURRENT_DATE` de la base
     * (UTC). Entre las 18:00 y las 24:00 hora SV (UTC-6) esa fecha ya es la del dia siguiente, asi que la serie se
     * corre un dia respecto a los conteos y a "Hoy" del Inicio, que usan limites de dia SV (`svDayBounds`). No se
     * compensa en el cliente.
     */
    async getSalesTrend(
        tenantId: string,
        userId: string,
        roles: string[],
        days: number
    ): Promise<SalesTrendPoint[]> {
        const { data, error } = await supabase.rpc('get_sales_trend', {
            p_tenant_id: tenantId,
            p_user_id: userId,
            p_roles: roles,
            p_days: days
        });

        if (error) {
            Logger.error('Error en RPC get_sales_trend', { tenantId, userId, roles, days }, error);
            throw error;
        }

        return (data || []) as SalesTrendPoint[];
    },

    /**
     * Reporte detallado de Vendedores (US-REP-03 CA1, CA4)
     */
    async getSellerReport(
        tenantId: string,
        startDate: string,
        endDate: string
    ): Promise<SellerReportItem[]> {
        const { data, error } = await supabase.rpc('get_report_sellers', {
            p_tenant_id: tenantId,
            p_start_date: startDate,
            p_end_date: endDate
        });

        if (error) throw error;
        return (data || []) as SellerReportItem[];
    },

    /**
     * Reporte detallado de Productos (US-REP-03 CA2, CA4)
     */
    async getProductReport(
        tenantId: string,
        startDate: string,
        endDate: string
    ): Promise<ProductReportItem[]> {
        const { data, error } = await supabase.rpc('get_report_products', {
            p_tenant_id: tenantId,
            p_start_date: startDate,
            p_end_date: endDate
        });

        if (error) throw error;
        return (data || []) as ProductReportItem[];
    },

    /**
     * Reporte detallado de Clientes (US-REP-03 CA3, CA4)
     */
    async getCustomerReport(
        tenantId: string,
        startDate: string,
        endDate: string
    ): Promise<CustomerReportItem[]> {
        const { data, error } = await supabase.rpc('get_report_customers', {
            p_tenant_id: tenantId,
            p_start_date: startDate,
            p_end_date: endDate
        });

        if (error) throw error;
        return (data || []) as CustomerReportItem[];
    }
};

export interface SalesTrendPoint {
    label: string;
    fullDate: string;
    current: number;
    previous: number;
}
