export type PreviewPaymentMethod = {
    method: 'mpesa' | 'binance'; currency: 'KES' | 'USDT';
    configured: true; available: false; status: 'inactive' | 'integration_pending';
};
export function parsePreviewPaymentMethods(value: unknown): PreviewPaymentMethod[] | null {
    if (!Array.isArray(value) || value.length > 2) return null;
    const seen = new Set<string>();
    const methods: PreviewPaymentMethod[] = [];
    for (const v of value) {
        if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
        const r = v as Record<string, unknown>;
        if ((r.method !== 'mpesa' && r.method !== 'binance') || seen.has(r.method) ||
            r.currency !== (r.method === 'mpesa' ? 'KES' : 'USDT') ||
            r.configured !== true || r.available !== false ||
            (r.status !== 'inactive' && r.status !== 'integration_pending')) return null;
        seen.add(r.method);
        methods.push({ method: r.method, currency: r.method === 'mpesa' ? 'KES' : 'USDT',
            configured: true, available: false, status: r.status });
    }
    return methods;
}
