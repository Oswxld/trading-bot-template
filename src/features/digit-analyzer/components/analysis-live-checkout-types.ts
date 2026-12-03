import type { PreviewPaymentMethod } from './analysis-payment-methods';
export type PilotQuote = { channel_id: string; amount: '5.00'; currency: 'KES'; recipient: 'Meridian Analysis'; shortcode: '1979737' };
export type CheckoutCatalog = { methods: PreviewPaymentMethod[]; pilot: PilotQuote | null; pendingPaymentId: string | null };
export type PilotResult = { outcome: 'accepted' | 'unknown'; paymentId: string };
export function parsePilotQuote(v: unknown): PilotQuote | null {
    if (!v || typeof v !== 'object') return null;
    const r = v as Record<string, unknown>;
    if (r.channel_id !== 'b5163987-787d-471b-9603-c2af7fbbbf06' || r.amount !== '5.00' ||
        r.currency !== 'KES' || r.recipient !== 'Meridian Analysis' || r.shortcode !== '1979737') return null;
    return {channel_id:r.channel_id,amount:r.amount,currency:r.currency,recipient:r.recipient,shortcode:r.shortcode};
}

export type PilotStatus = { status: 'pending' | 'paid' | 'failed' | 'cancelled' | 'expired' | 'refunded' | 'partially_refunded' | 'chargeback'; hasAccess: boolean };
export type CheckPilotStatus = (paymentId: string, signal: AbortSignal) => Promise<PilotStatus>;
