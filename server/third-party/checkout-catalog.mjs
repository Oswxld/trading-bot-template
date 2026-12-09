// Strict projection of the authenticated central payment catalog.
// The browser receives public payment details only, never merchant credentials.
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const text=(v,max)=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v);
const date=v=>typeof v==='string'&&v.length<=64&&Number.isFinite(Date.parse(v));
const methodCurrency=(m,c)=>m==='mpesa'?c==='KES':m==='binance'?c==='USDT':m==='card'&&['KES','USD'].includes(c);
export const isPaymentId=v=>typeof v==='string'&&UUID.test(v);
export function paymentAmount(v,m,c){
 if(!methodCurrency(m,c)||typeof v!=='string'||!/^\d{1,16}(?:\.\d{1,8})?$/.test(v))return null;
 const [whole,fraction='']=v.split('.');
 const units=BigInt(whole+fraction.padEnd(8,'0'));
 if(units<=0n)return null;
 if(m==='mpesa'&&(units%100000000n!==0n||!Number.isSafeInteger(Number(v))))return null;
 return (units/100000000n).toString()+'.'+(units%100000000n).toString().padStart(8,'0');
}
export function sameAmount(a,b,m,c){const x=paymentAmount(a,m,c);return x!==null&&x===paymentAmount(b,m,c);}
export function parsePaymentRecord(v,expectedId){
 if(!record(v)||!isPaymentId(v.id)||(expectedId!==undefined&&v.id!==expectedId)||!paymentAmount(v.amount,v.payment_method,v.currency)||!['pending','paid','failed','cancelled','expired','refunded','partially_refunded','chargeback'].includes(v.status))return null;
 if(v.expires_at!==null&&v.expires_at!==undefined&&!date(v.expires_at))return null;
 if(v.paid_at!==null&&v.paid_at!==undefined&&!date(v.paid_at))return null;
 if(['paid','partially_refunded','refunded','chargeback'].includes(v.status)&&!date(v.paid_at))return null;
 return {id:v.id,payment_method:v.payment_method,amount:v.amount,currency:v.currency,status:v.status,expires_at:v.expires_at??null,paid_at:v.paid_at??null};
}
export function parsePaymentMethods(value){
 if(!Array.isArray(value)||value.length>2)return null;
 const result=[],seen=new Set();
 for(const row of value){
  if(!record(row)||!['mpesa','binance'].includes(row.method)||seen.has(row.method)||!methodCurrency(row.method,row.currency)||row.configured!==true||row.available!==false||!['inactive','integration_pending'].includes(row.status))return null;
  seen.add(row.method);result.push({method:row.method,currency:row.currency,configured:true,available:false,status:row.status});
 }
 return result;
}
export function parsePilotCheckout(v){
 if(!record(v)||!isPaymentId(v.channel_id)||v.currency!=='KES'||!paymentAmount(v.amount,'mpesa','KES')||!text(v.recipient,256)||typeof v.shortcode!=='string'||!/^\d{1,20}$/.test(v.shortcode))return null;
 return {channel_id:v.channel_id,amount:v.amount,currency:'KES',recipient:v.recipient,shortcode:v.shortcode};
}
export function parseCheckoutCatalog(v,access){
 if(!record(v)||v.quote_only!==true||!record(v.product)||v.product.name!=='Analysis Tool'||v.product.price!==access.price||v.product.currency!==access.currency||v.product.billing_type!=='one_time'||v.product.access_type!=='lifetime'||!Array.isArray(v.payment_methods)||v.payment_methods.length>3||typeof v.quote_available!=='boolean'||!record(v.pricing)||v.pricing.estimated!==true)return null;
 const pending=v.pending_payment===null?null:parsePaymentRecord(v.pending_payment);
 if(v.pending_payment!==null&&(!pending||pending.status!=='pending'))return null;
 const methods=[],seen=new Set();
 for(const r of v.payment_methods){
  if(!record(r)||!isPaymentId(r.channel_id)||!['mpesa','binance'].includes(r.method)||seen.has(r.method)||!methodCurrency(r.method,r.currency)||typeof r.available!=='boolean'||!Array.isArray(r.required_fields)||r.required_fields.join(',')!==(r.method==='mpesa'?'phone_number':''))return null;
  seen.add(r.method);
  const b={channel_id:r.channel_id,method:r.method,currency:r.currency,display_name:r.method==='mpesa'?'M-Pesa':'Binance Pay',required_fields:r.method==='mpesa'?['phone_number']:[]};
  if(!r.available){
   methods.push({...b,available:false,reason:['METHOD_UNAVAILABLE','PRICING_UNAVAILABLE'].includes(r.reason)?r.reason:'METHOD_UNAVAILABLE',estimated_amount:null,exchange_rate:null,quote_valid_until:null});continue;
  }
  // Do not advertise live Binance/card merely because a quote exists.
  if(r.method!=='mpesa'||!paymentAmount(r.estimated_amount,r.method,r.currency)||!text(r.recipient,256)||typeof r.shortcode!=='string'||!/^\d{1,20}$/.test(r.shortcode)||typeof r.exchange_rate!=='string'||!/^\d{1,16}(?:\.\d{1,8})?$/.test(r.exchange_rate)||Number(r.exchange_rate)<=0||!date(r.quote_valid_until))return null;
  methods.push({...b,available:true,estimated_amount:r.estimated_amount,exchange_rate:r.exchange_rate,quote_valid_until:r.quote_valid_until,recipient:r.recipient,shortcode:r.shortcode});
 }
 const ready=methods.filter(r=>r.available),expiry=ready.map(r=>r.quote_valid_until).sort()[0]??null;
 if(v.quote_available!==(ready.length>0)||v.pricing.quote_valid_until!==expiry||(pending&&ready.length))return null;
 return {product:{name:'Analysis Tool',price:access.price,currency:access.currency,billing_type:'one_time',access_type:'lifetime'},quote_only:true,pending_payment:pending,payment_methods:methods,quote_available:ready.length>0,pricing:{estimated:true,quote_valid_until:expiry}};
}
