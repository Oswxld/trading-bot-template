import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AnalysisCheckoutPreview from '../components/analysis-checkout-preview';
import AnalysisLiveCheckout from '../components/analysis-live-checkout';
import type { AnalysisAccess } from '../components/analysis-access';
import { parseCheckoutCatalog, formatCheckoutAmount, type CheckoutCatalog, type PilotQuote, type PilotResult, type PilotStatus } from '../components/analysis-live-checkout-types';

const quote:PilotQuote={channel_id:'b5163987-787d-471b-9603-c2af7fbbbf06',amount:'9750',currency:'KES',recipient:'Authorized merchant',shortcode:'1234567',quoteToken:'abc.'+'a'.repeat(64),expiresAt:new Date(Date.now()+600000).toISOString()};
const access:AnalysisAccess={website_active:true,paywall_enabled:true,has_purchased:false,has_access:false,price:'75.00',currency:'USD',reason:'purchase_required'};
const catalog:CheckoutCatalog={methods:[{method:'mpesa',currency:'KES',configured:true,available:false,status:'integration_pending'}],pilot:quote,pendingPaymentId:null};
const pending='123e4567-e89b-42d3-a456-426614174000';
const props=()=>({
 onRefresh:jest.fn(),
 submitCheckout:jest.fn(async (_phone:string,id:string,_quote:PilotQuote):Promise<PilotResult>=>({outcome:'accepted',paymentId:id})),
 checkPaymentStatus:jest.fn(async (_id:string,_signal:AbortSignal):Promise<PilotStatus>=>({status:'pending',hasAccess:false})),
});
describe('Friendly analysis gateway',()=>{
 it('keeps the checkout separated into method selection and explicitly authorized phone entry',async()=>{
  const handlers=props();
  render(<AnalysisCheckoutPreview {...handlers} access={access} accountId='CR123' loadMethods={async()=>catalog}/>);
  fireEvent.click(screen.getByRole('button',{name:/Continue to payment/}));
  const next=await screen.findByRole('button',{name:'Pay with M-Pesa'});
  expect(next).toBeEnabled();
  expect(screen.queryByLabelText('Your M-Pesa phone number')).not.toBeInTheDocument();
  fireEvent.click(next);
  const pay=screen.getByRole('button',{name:'Pay KSh 9,750.00 with M-Pesa'});
  expect(pay).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Your M-Pesa phone number'),{target:{value:'0712345678'}});
  expect(pay).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  expect(pay).toBeEnabled();
  expect(handlers.submitCheckout).not.toHaveBeenCalled();
  fireEvent.click(pay);
  await waitFor(()=>expect(handlers.submitCheckout).toHaveBeenCalledWith('254712345678',expect.any(String),quote));
 });
 it('resumes an existing pending payment instead of offering another purchase',async()=>{
  const handlers=props();
  render(<AnalysisCheckoutPreview {...handlers} access={access} loadMethods={async()=>({...catalog,pendingPaymentId:pending})}/>);
  fireEvent.click(screen.getByRole('button',{name:'Already paid? Verify payment'}));
  await screen.findByRole('button',{name:/I’ve paid/});
  expect(screen.queryByRole('button',{name:/Pay KSh/})).not.toBeInTheDocument();
  expect(screen.queryByRole('button',{name:/Back/})).not.toBeInTheDocument();
  await waitFor(()=>expect(handlers.checkPaymentStatus).toHaveBeenCalledWith(pending,expect.anything()));
  expect(handlers.submitCheckout).not.toHaveBeenCalled();
 });
 it('does not offer a live payment when the pilot is unavailable',async()=>{
  const handlers=props();
  render(<AnalysisCheckoutPreview {...handlers} access={access} loadMethods={async()=>({...catalog,pilot:null})}/>);
  fireEvent.click(screen.getByRole('button',{name:/Continue to payment/}));
  expect(await screen.findByRole('button',{name:'Payment unavailable'})).toBeDisabled();
  expect(screen.queryByLabelText('Your M-Pesa phone number')).not.toBeInTheDocument();
  expect(handlers.submitCheckout).not.toHaveBeenCalled();
 });
 it('does not grant access on a paid record lacking the required license',async()=>{
  const handlers=props();
  handlers.checkPaymentStatus.mockResolvedValue({status:'paid',hasAccess:false});
  render(<AnalysisLiveCheckout {...handlers} quote={null} initialPendingId={pending}/>);
  await screen.findByRole('button',{name:'Refresh access'});
  expect(handlers.onRefresh).not.toHaveBeenCalled();
  expect(screen.queryByText("You're all set!")).not.toBeInTheDocument();
 });
});

describe('Dynamic checkout contract',()=>{
 const apiCatalog=()=>({payment_methods:catalog.methods,pending_payment:null,checkout_catalog:{
  product:{name:'Analysis Tool',price:access.price,currency:access.currency,billing_type:'one_time',access_type:'lifetime'},
  quote_only:true,pending_payment:null,payment_methods:[{channel_id:quote.channel_id,method:'mpesa',currency:'KES',available:true,estimated_amount:quote.amount,recipient:quote.recipient,shortcode:quote.shortcode,quote_token:quote.quoteToken,quote_valid_until:quote.expiresAt}]}});
 it('parses the actual payable amount, merchant and signed quote instead of pilot constants',()=>{
  expect(parseCheckoutCatalog(apiCatalog(),access)?.pilot).toEqual(quote);
  expect(formatCheckoutAmount('9750.00000000','KES')).toBe('KSh 9,750.00');
  expect(formatCheckoutAmount('0.12345678','USDT')).toBe('USDT 0.12345678');
  expect(parseCheckoutCatalog(apiCatalog(),{...access,price:'100.00'})).toBeNull();
 });
 it('rejects missing or expired token and unsupported live method',()=>{
  const expired=apiCatalog();expired.checkout_catalog.payment_methods[0].quote_valid_until=new Date(0).toISOString();
  expect(parseCheckoutCatalog(expired,access)).toBeNull();
  const missing=apiCatalog();missing.checkout_catalog.payment_methods[0].quote_token='';
  expect(parseCheckoutCatalog(missing,access)).toBeNull();
  const unsupported=apiCatalog();unsupported.checkout_catalog.payment_methods[0].method='binance';
  expect(parseCheckoutCatalog(unsupported,access)).toBeNull();
 });
 it('automatically resumes an existing payment on opening the analysis tab',async()=>{
  const handlers=props(),initial={...catalog,pilot:null,pendingPaymentId:pending,pendingPayment:{id:pending,amount:'500.00',currency:'KES' as const,payment_method:'mpesa' as const}};
  render(<AnalysisCheckoutPreview {...handlers} access={access} initialCatalog={initial} loadMethods={async()=>initial}/>);
  await screen.findByRole('button',{name:/I’ve paid/});
  expect(screen.getAllByText('KSh 500.00').length).toBeGreaterThan(0);
  expect(handlers.submitCheckout).not.toHaveBeenCalled();
 });
 it('expired quote never submits and offers refresh',()=>{
  const handlers=props(),onQuoteRefresh=jest.fn();
  render(<AnalysisLiveCheckout {...handlers} quote={{...quote,expiresAt:new Date(0).toISOString()}} onQuoteRefresh={onQuoteRefresh}/>);
  fireEvent.click(screen.getByRole('button',{name:'Refresh payment details'}));
  expect(onQuoteRefresh).toHaveBeenCalled();
  expect(handlers.submitCheckout).not.toHaveBeenCalled();
 });
});
