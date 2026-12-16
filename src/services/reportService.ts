import { supabase } from './authService';
import { Logger } from '../utils/logger';
import { svDayBounds, type TimeRange } from '../utils/svTime';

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
     * Inicio, "Hoy": total y pedidos del dia SV en curso. Usa `get_dashboard_metrics` con limites de dia SV
     * (UTC-6, ver `svDayBounds`) y solo lee `today`; el resto de la respuesta se descarta.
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
     * CA1, CA2 implementados con alineación temporal. La RPC deriva "hoy" y las ventanas en hora de El Salvador.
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
     * Inicio, "Ventas por vendedor": `get_home_sellers` (permiso pedidos.view, alcance decidido en la RPC) sobre una
     * ventana ya expresada en instantes UTC de limites SV (`periodWindow`).
     */
    async getHomeSellers(tenantId: string, range: TimeRange): Promise<SellerReportItem[]> {
        const { data, error } = await supabase.rpc('get_home_sellers', {
            p_tenant_id: tenantId,
            p_start_date: range.start,
            p_end_date: range.end
        });

        if (error) {
            Logger.error('Error en RPC get_home_sellers', { tenantId, range }, error);
            throw error;
        }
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
