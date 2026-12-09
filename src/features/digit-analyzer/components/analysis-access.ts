export type AnalysisAccess = {
    website_active: boolean; paywall_enabled: boolean; has_purchased: boolean; has_access: boolean;
    price: string; currency: 'USD' | 'KES' | 'USDT';
    reason: 'website_inactive' | 'active_license' | 'paywall_disabled' | 'purchase_required';
};

export function parseAnalysisAccess(value: unknown): AnalysisAccess | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const a = value as Record<string, unknown>;
    if (typeof a.website_active !== 'boolean' || typeof a.has_purchased !== 'boolean' ||
        typeof a.paywall_enabled !== 'boolean' || typeof a.has_access !== 'boolean' ||
        typeof a.price !== 'string' || !/^\d{1,10}(?:\.\d{1,2})?$/.test(a.price) ||
        Number(a.price) <= 0 || (a.currency !== 'USD' && a.currency !== 'KES' && a.currency !== 'USDT')) return null;
    const reason = !a.website_active ? 'website_inactive' : a.has_purchased ? 'active_license' :
        !a.paywall_enabled ? 'paywall_disabled' : 'purchase_required';
    if (a.reason !== reason || a.has_access !== (a.website_active && (a.has_purchased || !a.paywall_enabled))) return null;
    return { website_active: a.website_active, has_purchased: a.has_purchased, paywall_enabled: a.paywall_enabled,
        has_access: a.has_access, price: a.price, currency: a.currency, reason };
}
