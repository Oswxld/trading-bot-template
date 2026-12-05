import { useEffect, useRef, useState } from 'react';
import { normalizePreviewPhone } from './analysis-checkout-phone';
import { GatewayHeader, GatewayStatus, GatewayIcon, GatewayActions } from './analysis-gateway-ui';
import { formatCheckoutAmount, type PilotQuote, type SubmitCheckout, type CheckPilotStatus, type PaymentSummary } from './analysis-live-checkout-types';

type Stage = 'idle' | 'sending' | 'sent' | 'verifying' | 'success' | 'failed' | 'cancelled' | 'expired' | 'review';
type Props = { accountId?: string; onBack?:()=>void; quote: PilotQuote | null; initialPendingId?: string | null; initialPayment?: PaymentSummary | null; submitCheckout: SubmitCheckout; checkPaymentStatus: CheckPilotStatus; onRefresh: () => void; onQuoteRefresh?:()=>void };
export default function AnalysisLiveCheckout({ accountId, onBack, quote, initialPendingId, initialPayment, submitCheckout, checkPaymentStatus, onRefresh, onQuoteRefresh }: Props) {
    const [phone, setPhone] = useState('');
    const [payment,setPayment]=useState<PaymentSummary|null>(initialPayment??null);
    const [quoteExpired,setQuoteExpired]=useState(()=>!!quote&&Date.parse(quote.expiresAt)<=Date.now());
    const [maskedPhone,setMaskedPhone]=useState('');
    const [confirmed, setConfirmed] = useState(false);
    const [stage, setStage] = useState<Stage>(initialPendingId ? 'verifying' : 'idle');
    const [paymentId, setPaymentId] = useState(initialPendingId ?? '');
    const [deadline, setDeadline] = useState(0);
    const [seconds, setSeconds] = useState(0);
    const [pollCycle, setPollCycle] = useState(0);
    const [manualBusy, setManualBusy] = useState(false);
    const manualRequest = useRef(false);
    const [message, setMessage] = useState(initialPendingId ? 'Resuming your existing payment. No additional STK push will be sent.' : '');
    const inFlight = useRef(false);
    const mounted = useRef(true);
    useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    const refreshRef = useRef(onRefresh);
    refreshRef.current = onRefresh;
    useEffect(()=>{if(!quote||stage!=='idle')return;const tick=()=>setQuoteExpired(Date.parse(quote.expiresAt)<=Date.now());tick();const timer=window.setInterval(tick,1000);return()=>window.clearInterval(timer);},[quote,stage]);
    const waiting = stage === 'sent' || stage === 'verifying';
    const locked = stage !== 'idle';
    useEffect(() => {
        if (stage !== 'sent') return;
        const tick = () => {
            const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
            setSeconds(remaining);
            if (remaining === 0) setStage(s => s === 'sent' ? 'verifying' : s);
        };
        tick();
        const timer = window.setInterval(tick, 200);
        return () => window.clearInterval(timer);
    }, [stage, deadline]);
    useEffect(() => {
        if (!waiting || !paymentId) return;
        const controller = new AbortController();
        const end = Date.now() + 300000;
        let timer: number | undefined;
        const poll = async () => {
            try {
                const status = await checkPaymentStatus(paymentId, controller.signal);
                if (controller.signal.aborted) return;
                if(status.payment)setPayment(status.payment);
                const wasManual = manualRequest.current;
                manualRequest.current = false;
                setManualBusy(false);
                if (status.status === 'paid' && status.hasAccess) { setStage('success'); setMessage('Payment verified. Opening Analysis Tool…'); return; }
                if (status.status === 'failed' || status.status === 'cancelled' || status.status === 'expired') { setStage(status.status); setMessage('Payment ' + status.status + '. No license was issued for this transaction.'); return; }
                if (status.status !== 'pending') { setStage('review'); setMessage('Payment requires review. Do not pay again.'); return; }
                if (wasManual) setMessage('Payment is still pending. We will keep checking with the provider. Do not pay again.');
            } catch {
                if (controller.signal.aborted) return;
                if (manualRequest.current) setMessage('Verification could not be completed yet. No new payment was requested. Try checking again shortly.');
                manualRequest.current = false;
                setManualBusy(false);
            }
            if (Date.now() < end) timer = window.setTimeout(() => void poll(), 3000);
            else { setStage('verifying'); setMessage('Still awaiting verification. Check status or contact support; do not pay again.'); }
        };
        void poll();
        return () => { controller.abort(); if (timer !== undefined) window.clearTimeout(timer); };
    }, [waiting, paymentId, pollCycle, checkPaymentStatus]);
    useEffect(() => {
        if (stage !== 'success') return;
        const timer = window.setTimeout(() => refreshRef.current(), 1200);
        return () => window.clearTimeout(timer);
    }, [stage]);
    const start = async () => {
        const normalized = normalizePreviewPhone(phone);
        if (!quote || !normalized || !confirmed || inFlight.current || locked) return;
        if(Date.parse(quote.expiresAt)<=Date.now()){setConfirmed(false);onQuoteRefresh?.();return;}
        inFlight.current = true; setStage('sending'); setMessage('');
        setMaskedPhone('0'+normalized.slice(3,6)+' ••• •'+normalized.slice(-2));
        const id = crypto.randomUUID(); setPaymentId(id);
        try {
            const result = await submitCheckout(normalized, id, quote);
            if (!mounted.current) return;
            if (result.outcome === 'accepted') { setDeadline(Date.now() + 15000); setSeconds(15); setStage('sent'); }
            else { setStage('verifying'); setMessage(result.outcome==='check_status'?'Checking the recorded payment. Do not pay again.':'Request outcome unknown. Check your phone and wait for verification.'); }
        } catch (e) {
            if (!mounted.current) return;
            const code = e instanceof Error ? e.message : 'CHECKOUT_OUTCOME_UNKNOWN';
            if (['QUOTE_EXPIRED','QUOTE_CONFIRMATION_REQUIRED','PRICE_CHANGED','PRICE_OR_CHANNEL_CHANGED'].includes(code)) {
                setConfirmed(false);
                if(onQuoteRefresh){onQuoteRefresh();return;}
                setStage('review');setMessage('Payment details changed. Refresh and confirm the updated quote.');
            } else if (['METHOD_UNAVAILABLE','ALREADY_PURCHASED','PAYMENT_PENDING','BAD_REQUEST','SESSION_CHANGED','RECOVERY_UNAVAILABLE'].includes(code)) {
                setStage('review'); setMessage(code === 'PAYMENT_PENDING' ? 'A payment is already pending. Refresh access to resume it; do not pay again.' : 'Checkout could not be started. Refresh access or contact support before retrying.');
            } else { setStage('verifying'); setMessage('Request outcome unknown. Check your phone and wait for verification.'); }
        } finally {
            inFlight.current = false;
            if (mounted.current) { setPhone(''); setConfirmed(false); }
        }
    };
    const retry = () => { refreshRef.current(); };
    const verifyNow = () => {
        if (!waiting || !paymentId || manualRequest.current) return;
        manualRequest.current = true; setManualBusy(true); setMessage('Checking your existing payment with the provider…');
        setPollCycle(n => n + 1);
    };
    const price=payment?formatCheckoutAmount(payment.amount,payment.currency):quote&&!initialPendingId?formatCheckoutAmount(quote.amount,quote.currency):null;
    const failed=stage==='failed'||stage==='cancelled'||stage==='expired';
    const phoneValid=!!normalizePreviewPhone(phone);
    const title=stage==='sending'?'Sending your payment prompt':stage==='sent'?'Check your phone':stage==='verifying'?"We're checking your payment":stage==='success'?"You're all set!":stage==='failed'?'Payment failed':stage==='cancelled'?'Payment cancelled':stage==='expired'?'Payment expired':"Let's check your payment";
    return <>
        <GatewayHeader accountId={accountId} back={stage==='idle'&&!initialPendingId?onBack:undefined} step={stage==='idle'?'Step 2 of 2':undefined}>
            <div className='ag-order-band'><div><h2>{stage==='idle'&&quote?quote.recipient:'Analysis Tool'}</h2><p>{stage==='idle'&&quote?'Till '+quote.shortcode+' · M-Pesa':initialPendingId?'Existing payment':'One-time access · M-Pesa'}</p></div>{price&&<div className='ag-price'><small>Amount</small><strong>{price}</strong></div>}</div>
        </GatewayHeader>
        {stage==='idle'&&quote&&!initialPendingId?<>
            <div className='ag-body'>
                <div className='ag-intro'><h2>What's your M-Pesa number?</h2><p>We'll send a payment prompt directly to your phone.</p></div>
                <section className='ag-panel'>
                    <label htmlFor='analysis-live-phone'>Your M-Pesa phone number</label>
                    <div className='ag-phone-field'><GatewayIcon name='phone'/><input id='analysis-live-phone' type='tel' inputMode='tel' maxLength={24} autoComplete='off' value={phone} disabled={locked} onChange={e=>setPhone(e.target.value)} placeholder='07XX XXX XXX' aria-invalid={!!phone.trim()&&!phoneValid} aria-describedby='ag-phone-formats'/></div>
                    <div id='ag-phone-formats' className='ag-formats'><span>Formats:</span><code>07XX…</code><code>01XX…</code><code>+254…</code></div>
                    {phone.trim()&&!phoneValid&&<p className='ag-error-text'>Enter a valid Kenyan mobile number.</p>}
                    <label className='analysis-paywall__consent' htmlFor='analysis-live-consent'>
                        <input id='analysis-live-consent' type='checkbox' checked={confirmed} disabled={locked} onChange={e=>setConfirmed(e.target.checked)}/>
                        <span className='analysis-paywall__consent-copy'><strong>Confirm payment request</strong><span>Send a real M-Pesa prompt for <b>{price}</b> to my phone, payable to the displayed Till.</span><small>{confirmed?'Authorized':'Tap to authorize the payment request.'}</small></span>
                    </label>
                </section>
                <div className='ag-security'><GatewayIcon name='lock'/><p>Only enter your M-Pesa PIN on your phone, never on this website.</p></div>
                <p className='ag-note'>Your Analysis Tool opens after payment is verified.</p>
                {quoteExpired&&<p role='alert' className='ag-error-text'>This payment quote has expired. Refresh the details before paying.</p>}
            </div>
            <GatewayActions>{quoteExpired?<button type='button' className='analysis-paywall__primary' onClick={onQuoteRefresh??onRefresh}>Refresh payment details</button>:<button type='button' className='analysis-paywall__primary' disabled={!quote||locked||!confirmed||!phoneValid} onClick={()=>void start()}><GatewayIcon name='phone'/>Pay {price} with M-Pesa</button>}</GatewayActions>
        </>:<>
            <div className='ag-body ag-center'>
                <div role={failed?'alert':'status'} className='ag-transaction-status'>
                    <GatewayStatus title={title} tone={stage==='success'?'success':failed?'error':stage==='sending'?'neutral':'pending'} icon={stage==='success'?'check':stage==='sent'?'phone':waiting?'lock':'alert'} loading={stage==='sending'}>
                        {stage==='sending'?<p>We're sending your M-Pesa request. No need to press Pay again.</p>:
                         stage==='sent'?<><p>We've sent an M-Pesa prompt{maskedPhone?' to ':'.'}{maskedPhone&&<strong className='ag-mono'>{maskedPhone}</strong>}{maskedPhone?'.':''} Confirm or cancel it on your phone.</p><div className='ag-timer'><strong>00:{String(seconds).padStart(2,'0')}</strong><div className='ag-progress' role='progressbar' aria-label='Initial prompt window remaining' aria-valuemin={0} aria-valuemax={15} aria-valuenow={seconds}><span style={{width:Math.max(0,Math.min(100,seconds/15*100))+'%'}}/></div><small>Waiting for your phone · verification continues after the timer.</small></div></>:
                         stage==='success'?<p>Your payment has been verified. Your Analysis Tool is unlocked.</p>:
                         stage==='verifying'?<p>We're checking your existing payment. You don't need to pay again.</p>:
                         failed?<p>Your payment was {stage}. No license was issued for this transaction.</p>:<p>We need to check your payment before you try again.</p>}
                        {price&&<div className='ag-summary-row'><span>{stage==='success'?'Amount paid':'Payment amount'}</span><strong>{price}</strong></div>}
                        {stage==='success'&&<div className='ag-summary-row'><span>Access status</span><strong className='ag-success-text'>Active</strong></div>}
                        {paymentId&&<div className='ag-reference'><span>Payment reference</span><code>{paymentId}</code></div>}
                        {message&&<p className='ag-note'>{message}</p>}
                    </GatewayStatus>
                </div>
                {waiting&&<p className='ag-note'>Enter your M-Pesa PIN only on your phone. If you've already paid, we'll check the same payment reference.</p>}
            </div>
            <GatewayActions>
                {stage==='sending'&&<button type='button' className='analysis-paywall__primary' disabled aria-busy='true'><span className='analysis-paywall__spinner' aria-hidden='true'/>Sending STK push…</button>}
                {waiting&&<button type='button' className='ag-pending-button' disabled={manualBusy} aria-busy={manualBusy} onClick={verifyNow}>{manualBusy?<><span className='analysis-paywall__spinner' aria-hidden='true'/>Verifying payment…</>:<><GatewayIcon name='check'/>I’ve paid — verify payment</>}</button>}
                {failed&&<button type='button' className='analysis-paywall__primary' onClick={retry}>Try again</button>}
                {stage==='review'&&<button type='button' className='analysis-paywall__primary' onClick={onRefresh}>Refresh access</button>}
                {stage==='success'&&<button type='button' className='analysis-paywall__primary' disabled><GatewayIcon name='check'/>Opening Analysis Tool…</button>}
            </GatewayActions>
        </>}
    </>;
}
