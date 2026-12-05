import { useEffect, useState } from 'react';
import type { PreviewPaymentMethod } from './analysis-payment-methods';
import type { AnalysisAccess } from './analysis-access';
import { normalizePreviewPhone } from './analysis-checkout-phone';
import type { CheckoutCatalog, PilotQuote, PilotResult, CheckPilotStatus } from './analysis-live-checkout-types';
import AnalysisLiveCheckout from './analysis-live-checkout';
import { GatewayHeader, GatewayIcon, GatewayStatus, GatewayActions } from './analysis-gateway-ui';

type Props = { accountId?: string; access: AnalysisAccess; onRefresh: () => void; loadMethods: (signal: AbortSignal) => Promise<CheckoutCatalog>; submitCheckout: (phone: string, paymentId: string) => Promise<PilotResult>; checkPaymentStatus: CheckPilotStatus };

// Local form validation and read-only catalog preview. No payment submission or entitlement changes.
export default function AnalysisCheckoutPreview({ accountId, access, onRefresh, loadMethods, submitCheckout, checkPaymentStatus }: Props) {
    const [open, setOpen] = useState(false);
    const [phoneStep,setPhoneStep]=useState(false);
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
        setPhoneStep(false); setMethods(null); setPilot(null); setPendingPaymentId(null); setFailed(false); setTestPhone(''); setValidated(false);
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

    const back=()=>{resetPhone();setPhoneStep(false);setVerificationOnly(false);setOpen(false);};
    const openCheckout=(verify:boolean)=>{setMethods(null);setPilot(null);setPendingPaymentId(null);setFailed(false);resetPhone();setPhoneStep(false);setVerificationOnly(verify);setOpen(true);};
    const live=!!pendingPaymentId||(!verificationOnly&&!!pilot&&phoneStep);
    const features=[
        {icon:'spark',title:'Live market intelligence',copy:'Follow live ticks, digit distributions and historical market patterns.'},
        {icon:'chart',title:'Intelligent contract analysis',copy:'Explore observed probabilities and estimated returns.'},
        {icon:'bot',title:'Automated trading',copy:'Matches & Differs, Over & Under and configurable risk controls.'},
        {icon:'receipt',title:'Live performance reports',copy:'Track current sessions, overall results and trading history.'}
    ] as const;
    if(!open)return <>
        <GatewayHeader accountId={accountId}><div className='ag-order-band'><div><span className='ag-pill'>One-time access</span><h2>Unlock your Analysis Tool</h2><p>Pay once. No subscription.</p></div><div className='ag-price'><small>Total</small><strong>{price}</strong></div></div></GatewayHeader>
        <div className='ag-body'>
            <section className='ag-panel'><h3>What's included</h3>{features.map(f=><div className='ag-feature' key={f.title}><span className='ag-feature-icon'><GatewayIcon name={f.icon}/></span><div><strong>{f.title}</strong><p>{f.copy}</p></div></div>)}<div className='ag-feature'><span className='ag-feature-icon'><GatewayIcon name='lock'/></span><div><strong>Made for your account</strong><p>One-time license for your verified account on this website. Access opens after payment is verified.</p></div></div></section>
            <button type='button' className='ag-recovery' onClick={()=>openCheckout(true)}><GatewayIcon name='receipt'/><span>Already paid? Verify payment</span><span aria-hidden='true'>›</span></button>
            <button type='button' className='ag-link' onClick={onRefresh}>Refresh access</button>
            <p className='analysis-paywall__disclaimer'>Historical observations and model estimates do not guarantee trading profits. This is not investment advice.</p>
        </div>
        <GatewayActions><button className='analysis-paywall__primary' type='button' onClick={()=>openCheckout(false)}>Continue to payment · {price}<GatewayIcon name='arrow'/></button></GatewayActions>
    </>;
    if(live&&!failed)return <AnalysisLiveCheckout key={pendingPaymentId??'new'} accountId={accountId} quote={pilot} initialPendingId={pendingPaymentId}
        submitCheckout={submitCheckout} checkPaymentStatus={checkPaymentStatus} onRefresh={onRefresh} onBack={()=>setPhoneStep(false)}/>;
    return <>
        <GatewayHeader accountId={accountId} back={back} step={verificationOnly?undefined:'Step 1 of 2'}><div className='ag-order-band'><div><h2>Analysis Tool</h2><p>One-time access</p></div><div className='ag-price'><small>Total</small><strong>{price}</strong></div></div></GatewayHeader>
        <div className='ag-body'>
            <div className='ag-intro'><h2>{verificationOnly?'Already paid?':'How would you like to pay?'}</h2><p>{verificationOnly?'We’ll look for your existing payment.':'Choose a payment method to continue.'}</p></div>
            {failed ? <>
                <div role='alert'><GatewayStatus title="Couldn't load payment options" tone='error'><p>Your access or price may have changed. Try again or refresh access.</p></GatewayStatus></div>
                <button type='button' onClick={()=>{setMethods(null);setFailed(false);setRetry(n=>n+1);}}>Retry</button><button type='button' className='ag-link' onClick={onRefresh}>Refresh access</button>
            </> : methods===null ? <div role='status'><GatewayStatus title={verificationOnly?'Looking for your payment':'Loading payment options'} loading><p>We're checking the available options for your account.</p></GatewayStatus></div>
            : verificationOnly ? <GatewayStatus title='No pending payment found' icon='receipt'><p>Refresh access to check for an issued license. If you have a receipt but no access, contact support before paying again.</p><button type='button' onClick={onRefresh}>Refresh access</button></GatewayStatus>
            : <>
                {methods.length===0&&<GatewayStatus title='No payment methods yet'><p>No payment methods have been configured for this website.</p></GatewayStatus>}
                <div className='ag-methods' aria-label='Configured payment methods'>
                    {methods.map(method=>{
                        const available=!!pilot&&method.method==='mpesa';
                        return <div key={method.method} className='ag-method-row' data-selected={available} aria-disabled={!available}>
                            <span className='ag-feature-icon'><GatewayIcon name={method.method==='mpesa'?'phone':'coin'}/></span>
                            <div className='ag-method-copy'><strong>{method.method==='mpesa'?'M-Pesa':'Binance Pay'}</strong><small>{method.currency} · {available?'Phone payment prompt':method.status==='inactive'?'Inactive':'Integration pending'}</small></div>
                            <span className='ag-pill' data-tone={available?'success':'neutral'}>{available?'Selected':'Unavailable'}</span>
                        </div>;
                    })}
                </div>
                {pilot&&<p className='ag-note'>Live payment test: a real M-Pesa request will be sent for KSh {pilot.amount}. Access opens only after verification.</p>}
                {!pilot&&methods.some(m=>m.method==='mpesa')&&<section className='ag-panel' aria-label='Local phone format test'>
                    <h3>Test M-Pesa phone format</h3><p>Use a sample number, not your personal number. This checks the format on your device only; no number is sent or saved.</p>
                    <label htmlFor='analysis-preview-phone'>Sample phone number</label><input id='analysis-preview-phone' type='tel' inputMode='tel' maxLength={24} value={testPhone} placeholder='+254 7XX XXX XXX' autoComplete='off' aria-invalid={validated&&!normalizePreviewPhone(testPhone)} onChange={e=>{setTestPhone(e.target.value);setValidated(false);}}/>
                    <button type='button' disabled={!testPhone.trim()} onClick={()=>setValidated(true)}>Validate test number</button>
                    {validated&&<p role={normalizePreviewPhone(testPhone)?'status':'alert'}>{normalizePreviewPhone(testPhone)?'Phone format accepted. No payment request or STK push was sent.':'Enter a Kenyan mobile number in 07, 01 or +254 format.'}</p>}
                </section>}
                {!pilot&&<p className='ag-note'>Checkout preview only. Payment submission is unavailable.</p>}
            </>}
            <p className='analysis-paywall__disclaimer'>Historical observations and model estimates do not guarantee trading profits.</p>
        </div>
        {!verificationOnly&&!failed&&methods!==null&&<GatewayActions><button type='button' className='analysis-paywall__primary' disabled={!pilot} onClick={()=>setPhoneStep(true)}>{pilot?'Pay with M-Pesa':'Payment unavailable'}{pilot&&<GatewayIcon name='arrow'/>}</button></GatewayActions>}
    </>;
}
