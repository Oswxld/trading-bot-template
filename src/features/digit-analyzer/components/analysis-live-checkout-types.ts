import type { AnalysisAccess } from './analysis-access';
import { parsePreviewPaymentMethods, type PreviewPaymentMethod } from './analysis-payment-methods';

export type PilotQuote = { channel_id: string; amount: string; currency: 'KES'; recipient: string; shortcode: string; quoteToken: string; expiresAt: string };
export type PaymentSummary = { id: string; amount: string; currency: 'KES' | 'USD' | 'USDT'; payment_method: 'mpesa' | 'binance' | 'card' };
export type CheckoutCatalog = { methods: PreviewPaymentMethod[]; pilot: PilotQuote | null; pendingPaymentId: string | null; pendingPayment?: PaymentSummary | null };
export type PilotResult = { outcome: 'accepted' | 'unknown' | 'check_status'; paymentId: string };
export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'cancelled' | 'expired' | 'refunded' | 'partially_refunded' | 'chargeback';
export type PilotStatus = { status: PaymentStatus; hasAccess: boolean; payment?: PaymentSummary };
export type CheckPilotStatus = (paymentId: string, signal: AbortSignal) => Promise<PilotStatus>;
export type SubmitCheckout = (phone: string, paymentId: string, quote: PilotQuote) => Promise<PilotResult>;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
export const validPaymentId=(v:unknown):v is string=>typeof v==='string'&&UUID.test(v);
export function formatCheckoutAmount(amount:string,currency:string):string {
    // Avoid rounding away a historical amount or using an imprecise JS number.
    const [whole,fraction='']=amount.split('.');
    const digits=whole.replace(/\B(?=(\d{3})+(?!\d))/g,',');
    const decimals=fraction.replace(/0+$/,'').padEnd(2,'0');
    return (currency==='KES'?'KSh ':currency==='USD'?'USD ':'USDT ')+digits+'.'+decimals;
}
export function parsePaymentSummary(v:unknown):PaymentSummary|null {
    if(!obj(v)||!validPaymentId(v.id)||typeof v.amount!=='string'||!/^\d{1,16}(?:\.\d{1,8})?$/.test(v.amount)||Number(v.amount)<=0)return null;
    const method=v.payment_method;
    const currency=v.currency;
    if(!((method==='mpesa'&&currency==='KES'&&Number.isSafeInteger(Number(v.amount)))||(method==='binance'&&currency==='USDT')||(method==='card'&&(currency==='USD'||currency==='KES'))))return null;
    return {id:v.id,amount:v.amount,currency:currency as PaymentSummary['currency'],payment_method:method as PaymentSummary['payment_method']};
}
export function parsePilotQuote(v:unknown,now=Date.now()):PilotQuote|null {
    if(!obj(v)||v.method!=='mpesa'||v.available!==true||!validPaymentId(v.channel_id)||v.currency!=='KES'||
        typeof v.estimated_amount!=='string'||!/^\d{1,16}(?:\.0{1,8})?$/.test(v.estimated_amount)||!Number.isSafeInteger(Number(v.estimated_amount))||Number(v.estimated_amount)<=0||
        typeof v.recipient!=='string'||!v.recipient.trim()||v.recipient.length>256||typeof v.shortcode!=='string'||!/^\d{1,20}$/.test(v.shortcode)||
        typeof v.quote_token!=='string'||v.quote_token.length>2048||!/^[A-Za-z0-9_-]+\.[a-f0-9]{64}$/.test(v.quote_token)||
        typeof v.quote_valid_until!=='string'||!Number.isFinite(Date.parse(v.quote_valid_until))||Date.parse(v.quote_valid_until)<=now)return null;
    return {channel_id:v.channel_id,amount:v.estimated_amount,currency:'KES',recipient:v.recipient,shortcode:v.shortcode,quoteToken:v.quote_token,expiresAt:v.quote_valid_until};
}
export function parseCheckoutCatalog(data:unknown,access:AnalysisAccess,now=Date.now()):CheckoutCatalog|null {
    if(!obj(data)||!obj(data.checkout_catalog))return null;
    const c=data.checkout_catalog,product=c.product;
    if(c.quote_only!==true||!obj(product)||product.name!=='Analysis Tool'||product.price!==access.price||product.currency!==access.currency||product.billing_type!=='one_time'||product.access_type!=='lifetime'||!Array.isArray(c.payment_methods)||c.payment_methods.length>3)return null;
    const pending=c.pending_payment===null?null:parsePaymentSummary(c.pending_payment);
    if(c.pending_payment!==null&&(!pending||!obj(c.pending_payment)||c.pending_payment.status!=='pending'))return null;
    if((obj(data.pending_payment)?data.pending_payment.id:null)!==(pending?.id??null))return null;
    const configured=parsePreviewPaymentMethods(data.payment_methods);
    if(configured===null&&!pending)return null;
    const methods=[...(configured??[])];
    let pilot:PilotQuote|null=null;
    const seen=new Set<string>();
    for(const row of c.payment_methods){
        if(!obj(row)||(row.method!=='mpesa'&&row.method!=='binance')||seen.has(row.method)||row.currency!==(row.method==='mpesa'?'KES':'USDT')||typeof row.available!=='boolean')return null;
        seen.add(row.method);
        if(row.available&&row.method!=='mpesa')return null;
        if(row.available){pilot=parsePilotQuote(row,now);if(!pilot)return null;}
        if(!methods.some(m=>m.method===row.method))methods.push({method:row.method,currency:row.method==='mpesa'?'KES':'USDT',configured:true,available:false,status:'integration_pending'});
    }
    if(pending&&pilot)return null;
    return {methods,pilot,pendingPaymentId:pending?.id??null,pendingPayment:pending};
}
