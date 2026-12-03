import { useState } from 'react';
import type { AnalysisAccess } from './analysis-access';

type Props = { access: AnalysisAccess; onRefresh: () => void };

// UI-only pilot: no checkout request, payment method discovery, phone collection,
// payment credentials, payment dispatch, or entitlement changes.
export default function AnalysisCheckoutPreview({ access, onRefresh }: Props) {
    const [open, setOpen] = useState(false);
    const amount = new Intl.NumberFormat('en-KE', {
        minimumFractionDigits: 2, maximumFractionDigits: 2,
    }).format(Number(access.price));
    const price = access.currency === 'KES' ? `KSh ${amount}` : `${access.currency} ${amount}`;
    if (access.reason !== 'purchase_required' || !access.website_active || access.has_access) return null;

    return (
        <>
            {!open ? (
                <>
                    <p>Explore live and historical market ticks, digit distributions and observed statistical patterns.</p>
                    <div className='analysis-paywall__price'>{price}</div>
                    <p>One-time Analysis Tool license for your verified account on this website.</p>
                    <button className='analysis-paywall__primary' type='button' onClick={() => setOpen(true)}>
                        Continue to checkout preview
                    </button>
                    <button type='button' onClick={onRefresh}>Refresh access</button>
                </>
            ) : (
                <section className='analysis-paywall__checkout' aria-label='Analysis Tool checkout preview'>
                    <button className='analysis-paywall__back' type='button' onClick={() => setOpen(false)}>← Back</button>
                    <h3>Unlock Analysis Tool</h3>
                    <p>One-time license · Read-only market statistics</p>
                    <div className='analysis-paywall__order'>
                        <span>Analysis Tool access</span>
                        <strong>{price}</strong>
                    </div>
                    <p className='analysis-paywall__preview-note' role='note'>
                        Checkout preview only. Payment methods and payment submission are not enabled. No money will be collected.
                    </p>
                    <fieldset disabled className='analysis-paywall__method'>
                        <legend>Planned payment method</legend>
                        <label><input type='radio' checked readOnly name='preview-payment-method' /> M-Pesa</label>
                        <p>Availability and payment total will be confirmed when payment integration is enabled.</p>
                        <label htmlFor='analysis-preview-phone'>M-Pesa phone number</label>
                        <input id='analysis-preview-phone' type='tel' placeholder='+254 7XX XXX XXX' autoComplete='off' />
                    </fieldset>
                    <button type='button' disabled>Payment unavailable in preview</button>
                </section>
            )}
            <p className='analysis-paywall__disclaimer'>Historical observations do not predict future outcomes or guarantee trading profits. This is a market statistics tool, not investment advice.</p>
        </>
    );
}
