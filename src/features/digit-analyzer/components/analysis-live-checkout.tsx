import { useEffect, useRef, useState } from 'react';
import { normalizePreviewPhone } from './analysis-checkout-phone';
import type { PilotQuote, PilotResult, CheckPilotStatus } from './analysis-live-checkout-types';

type Stage = 'idle' | 'sending' | 'sent' | 'verifying' | 'success' | 'failed' | 'cancelled' | 'expired' | 'review';
type Props = { quote: PilotQuote | null; initialPendingId?: string | null; submitCheckout: (phone: string, id: string) => Promise<PilotResult>; checkPaymentStatus: CheckPilotStatus; onRefresh: () => void };
export default function AnalysisLiveCheckout({ quote, initialPendingId, submitCheckout, checkPaymentStatus, onRefresh }: Props) {
    const [phone, setPhone] = useState('');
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
        inFlight.current = true; setStage('sending'); setMessage('');
        const id = crypto.randomUUID(); setPaymentId(id);
        try {
            const result = await submitCheckout(normalized, id);
            if (!mounted.current) return;
            if (result.outcome === 'accepted') { setDeadline(Date.now() + 15000); setSeconds(15); setStage('sent'); }
            else { setStage('verifying'); setMessage('Request outcome unknown. Check your phone and wait for verification.'); }
        } catch (e) {
            if (!mounted.current) return;
            const code = e instanceof Error ? e.message : 'CHECKOUT_OUTCOME_UNKNOWN';
            if (['METHOD_UNAVAILABLE','PRICE_CHANGED','ALREADY_PURCHASED','PAYMENT_PENDING','CHECKOUT_CONFLICT','BAD_REQUEST'].includes(code)) {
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
    return <div className='analysis-paywall__method'>
        <strong>{initialPendingId ? 'Existing M-Pesa payment' : 'M-Pesa — live payment test'}</strong>
        {quote && !initialPendingId && <><p>Recipient: {quote.recipient} · Till {quote.shortcode}</p>
        <p>Amount: KSh {quote.amount}</p>
        <label htmlFor='analysis-live-phone'>Your M-Pesa phone number</label>
        <input id='analysis-live-phone' type='tel' inputMode='tel' maxLength={24} autoComplete='off' value={phone} disabled={locked} onChange={e => setPhone(e.target.value)} placeholder='07XX XXX XXX'/>
        <label className='analysis-paywall__consent' htmlFor='analysis-live-consent'>
            <input id='analysis-live-consent' type='checkbox' checked={confirmed} disabled={locked} onChange={e => setConfirmed(e.target.checked)}/>
            <span className='analysis-paywall__consent-copy'>
                <strong>Confirm payment request</strong>
                <span>I authorize a real KSh 5 M-Pesa STK request to my phone for the displayed Till.</span>
                <small>{confirmed ? 'Authorized' : 'Tap this box to authorize payment.'}</small>
            </span>
        </label></>}
        <button className={'analysis-paywall__primary analysis-paywall__pay--' + stage} type='button' disabled={!quote || locked || !confirmed || !normalizePreviewPhone(phone)} onClick={() => void start()}>
            {stage === 'sending' ? <><span className='analysis-paywall__spinner' aria-hidden='true'/> Sending STK push…</> :
             stage === 'sent' ? <><span aria-hidden='true'>🔒</span> STK push sent · {seconds}s</> :
             stage === 'verifying' ? <><span aria-hidden='true'>🔒</span> Awaiting verification</> :
             stage === 'success' ? '✓ Payment verified' :
             stage === 'failed' || stage === 'cancelled' || stage === 'expired' ? 'Payment ' + stage :
             stage === 'review' ? 'Payment unavailable' : 'Pay KSh 5 with M-Pesa'}
        </button>
        {stage === 'sent' && <p role='status'>Confirm or cancel the prompt on your phone.</p>}
        {waiting && <button type='button' disabled={manualBusy} aria-busy={manualBusy} onClick={verifyNow}>{manualBusy ? <><span className='analysis-paywall__spinner' aria-hidden='true'/> Verifying payment…</> : 'I’ve paid — verify payment'}</button>}
        {(stage === 'failed' || stage === 'cancelled' || stage === 'expired') && <button type='button' onClick={retry}>Try again</button>}
        {stage === 'review' && <button type='button' onClick={onRefresh}>Refresh access</button>}
        <p>Enter your M-Pesa PIN only on your phone, not on this website.</p>
        {message && <p role='status'>{message}</p>}
        {paymentId && <p>Reference: {paymentId}</p>}
    </div>;
}
