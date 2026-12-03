import { useRef, useState } from 'react';
import { normalizePreviewPhone } from './analysis-checkout-phone';
import type { PilotQuote, PilotResult } from './analysis-live-checkout-types';

export default function AnalysisLiveCheckout({quote,submitCheckout}:{quote:PilotQuote;submitCheckout:(phone:string,id:string)=>Promise<PilotResult>}) {
    const [phone,setPhone]=useState('');
    const [confirmed,setConfirmed]=useState(false);
    const [busy,setBusy]=useState(false);
    const [message,setMessage]=useState('');
    const [locked,setLocked]=useState(false);
    const inFlight=useRef(false);
    const start=async()=>{
        const normalized=normalizePreviewPhone(phone);
        if(!normalized||!confirmed||inFlight.current||locked)return;
        inFlight.current=true;setBusy(true);setMessage('');
        const id=crypto.randomUUID();
        try {
            const result=await submitCheckout(normalized,id);
            setLocked(true);
            setMessage(result.outcome==='accepted'?'STK request accepted. Check your phone for the KSh 5 prompt. Payment is pending, not yet verified. Reference: '+result.paymentId:'Payment outcome is unknown. Check M-Pesa and contact the administrator before attempting another payment. Reference: '+result.paymentId);
        } catch(e) {
            const code=e instanceof Error?e.message:'CHECKOUT_OUTCOME_UNKNOWN';
            setLocked(true);
            setMessage(code==='PAYMENT_PENDING'?'A payment is already pending. Do not initiate another payment.':code==='METHOD_UNAVAILABLE'||code==='PRICE_CHANGED'||code==='ALREADY_PURCHASED'?'Payment is unavailable or the quote changed. Refresh access before attempting payment.':'Request outcome not confirmed. Check your phone and contact the administrator before retrying. Reference: '+id);
        } finally {setBusy(false);inFlight.current=false;setPhone('');setConfirmed(false);}
    };
    return <div className='analysis-paywall__method'>
        <strong>M-Pesa — live payment test</strong>
        <p>Recipient: {quote.recipient} · Till {quote.shortcode}</p>
        <p>Amount: KSh {quote.amount}</p>
        <label htmlFor='analysis-live-phone'>Your M-Pesa phone number</label>
        <input id='analysis-live-phone' type='tel' inputMode='tel' maxLength={24} autoComplete='off' value={phone} disabled={busy||locked} onChange={e=>setPhone(e.target.value)} placeholder='07XX XXX XXX'/>
        <label><input type='checkbox' checked={confirmed} disabled={busy||locked} onChange={e=>setConfirmed(e.target.checked)}/> I authorize a real KSh 5 STK request to my phone for the displayed Till.</label>
        <button className='analysis-paywall__primary' type='button' disabled={busy||locked||!confirmed||!normalizePreviewPhone(phone)} onClick={()=>void start()}>{busy?'Requesting STK push…':'Pay KSh 5 with M-Pesa'}</button>
        <p>Enter your M-Pesa PIN only on your phone, not on this website.</p>
        {message&&<p role='status'>{message}</p>}
    </div>;
}
