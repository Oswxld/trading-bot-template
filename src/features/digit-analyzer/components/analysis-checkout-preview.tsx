import { useEffect, useState } from 'react';
import type { PreviewPaymentMethod } from './analysis-payment-methods';
import type { AnalysisAccess } from './analysis-access';
import { normalizePreviewPhone } from './analysis-checkout-phone';
import type { CheckoutCatalog, PilotQuote, PilotResult, CheckPilotStatus } from './analysis-live-checkout-types';
import AnalysisLiveCheckout from './analysis-live-checkout';

type Props = { access: AnalysisAccess; onRefresh: () => void; loadMethods: (signal: AbortSignal) => Promise<CheckoutCatalog>; submitCheckout: (phone: string, paymentId: string) => Promise<PilotResult>; checkPaymentStatus: CheckPilotStatus };

// Local form validation and read-only catalog preview. No payment submission or entitlement changes.
export default function AnalysisCheckoutPreview({ access, onRefresh, loadMethods, submitCheckout, checkPaymentStatus }: Props) {
    const [open, setOpen] = useState(false);
    const [verificationOnly, setVerificationOnly] = useState(false);
    const [methods, setMethods] = useState<PreviewPaymentMethod[] | null>(null);
    const [pilot, setPilot] = useState<PilotQuote | null>(null);
    const [pendingPaymentId, setPendingPaymentId] = useState<string | null>(null);
    const [failed, setFailed] = useState(false);
    const [retry, setRetry] = useState(0);
    const [testPhone, setTestPhone] = useState('');
    const [validated, setValidated] = useState(false);
    const resetPhone = () => { setTestPhone(''); setValidated(false); };
    useEffect(() => {
        if (!open) return;
        const controller = new AbortController();
        setMethods(null); setPilot(null); setPendingPaymentId(null); setFailed(false); setTestPhone(''); setValidated(false);
        void loadMethods(controller.signal).then(result => {
            if (!controller.signal.aborted) { setMethods(result.methods); setPilot(result.pilot); setPendingPaymentId(result.pendingPaymentId); }
        }).catch(() => {
            if (!controller.signal.aborted) setFailed(true);
        });
        return () => controller.abort();
    }, [open, retry, loadMethods]);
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
                    <button className='analysis-paywall__primary' type='button' onClick={() => { setVerificationOnly(false); setOpen(true); }}>
                        Continue to checkout
                    </button>
                    <button type='button' onClick={() => { setVerificationOnly(true); setOpen(true); }}>Already paid? Verify payment</button>
                    <button type='button' onClick={onRefresh}>Refresh access</button>
                </>
            ) : (
                <section className='analysis-paywall__checkout' aria-label='Analysis Tool checkout preview'>
                    <button className='analysis-paywall__back' type='button' onClick={() => { resetPhone(); setVerificationOnly(false); setOpen(false); }}>← Back</button>
                    <h3>Unlock Analysis Tool</h3>
                    <p>One-time license · Read-only market statistics</p>
                    <div className='analysis-paywall__order'>
                        <span>Analysis Tool access</span>
                        <strong>{price}</strong>
                    </div>
                    <p className='analysis-paywall__preview-note' role='note'>
                        {pendingPaymentId ? 'You have an existing payment awaiting verification. Do not pay again.' : verificationOnly ? 'Checking for a previous payment on your verified account. No additional payment will be requested.' : pilot ? 'OswaldTest live payment test. You will receive a real M-Pesa prompt for KSh 5. This does not immediately unlock access.' : 'Checkout preview only. Payment submission is unavailable.'}
                    </p>
                    <div className='analysis-paywall__method' aria-label='Configured payment methods'>
                        <strong>Configured payment methods</strong>
                        {failed ? <>
                            <p role='alert'>Payment configurations could not be loaded or your access has changed.</p>
                            <button type='button' onClick={() => { setMethods(null); setFailed(false); setRetry(n => n + 1); }}>Retry</button>
                            <button type='button' onClick={onRefresh}>Refresh access</button>
                        </> : methods === null ? <p role='status'>Loading configured payment methods…</p> :
                            methods.length === 0 ? <p>No payment methods have been configured for this website.</p> :
                                methods.map(method => (
                                    <fieldset key={method.method} disabled className='analysis-paywall__method'>
                                        <legend>{method.method === 'mpesa' ? 'M-Pesa' : 'Binance Pay'}</legend>
                                        <p>{method.currency} · {pilot && method.method === 'mpesa' ? 'Available for live payment test' : method.status === 'inactive' ? 'Configured — inactive' : 'Configured — payment integration pending'}</p>

                                    </fieldset>
                                ))}
                    </div>
                    {!verificationOnly && !pilot && !pendingPaymentId && methods?.some(method => method.method === 'mpesa') && !failed && (
                        <div className='analysis-paywall__method' aria-label='Local phone format test'>
                            <strong>Test M-Pesa phone format</strong>
                            <p>Use a sample number, not your personal number. This check runs only in your browser; no number is sent or saved.</p>
                            <label htmlFor='analysis-preview-phone'>Sample phone number</label>
                            <input id='analysis-preview-phone' type='tel' inputMode='tel' maxLength={24}
                                value={testPhone} placeholder='+254 7XX XXX XXX' autoComplete='off'
                                aria-invalid={validated && !normalizePreviewPhone(testPhone)}
                                onChange={event => { setTestPhone(event.target.value); setValidated(false); }} />
                            <button type='button' disabled={!testPhone.trim()} onClick={() => setValidated(true)}>Validate test number</button>
                            {validated && <p role={normalizePreviewPhone(testPhone) ? 'status' : 'alert'}>
                                {normalizePreviewPhone(testPhone)
                                    ? 'Phone format accepted. No payment request or STK push was sent.'
                                    : 'Enter a Kenyan mobile number in 07, 01 or +254 format.'}
                            </p>}
                        </div>
                    )}
                    {(pendingPaymentId || (!verificationOnly && pilot)) && !failed ? <AnalysisLiveCheckout key={pendingPaymentId ?? 'new'} quote={pilot} initialPendingId={pendingPaymentId} submitCheckout={submitCheckout} checkPaymentStatus={checkPaymentStatus} onRefresh={onRefresh} /> :
                        verificationOnly ? (!failed && methods !== null && <div className='analysis-paywall__method'>
                            <p role='status'>No pending payment was found for this account. Refresh access to check for an issued license. If you have a receipt but no access, contact support before paying again.</p>
                            <button type='button' onClick={onRefresh}>Refresh access</button>
                        </div>) : <button type='button' disabled>Payment unavailable</button>}
                </section>
            )}
            <p className='analysis-paywall__disclaimer'>Historical observations do not predict future outcomes or guarantee trading profits. This is a market statistics tool, not investment advice.</p>
        </>
    );
}
