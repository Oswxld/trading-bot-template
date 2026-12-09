// Same format accepted by the existing checkout Edge Function. Local preview only.
// This checks formatting, not whether a number exists or belongs to the customer.
export function normalizePreviewPhone(value: string): string | null {
    if (typeof value !== 'string' || value.length > 24) return null;
    const normalized = value.replace(/[ -]/g, '').replace(/^\+/, '').replace(/^0/, '254');
    return /^254[17]\d{8}$/.test(normalized) ? normalized : null;
}
