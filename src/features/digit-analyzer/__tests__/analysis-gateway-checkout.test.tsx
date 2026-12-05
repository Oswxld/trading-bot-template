import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AnalysisCheckoutPreview from '../components/analysis-checkout-preview';
import AnalysisLiveCheckout from '../components/analysis-live-checkout';
import type { AnalysisAccess } from '../components/analysis-access';
import type { CheckoutCatalog, PilotQuote, PilotResult, PilotStatus } from '../components/analysis-live-checkout-types';

const quote:PilotQuote={channel_id:'b5163987-787d-471b-9603-c2af7fbbbf06',amount:'5.00',currency:'KES',recipient:'Meridian Analysis',shortcode:'1979737'};
const access:AnalysisAccess={website_active:true,paywall_enabled:true,has_purchased:false,has_access:false,price:'5.00',currency:'KES',reason:'purchase_required'};
const catalog:CheckoutCatalog={methods:[{method:'mpesa',currency:'KES',configured:true,available:false,status:'integration_pending'}],pilot:quote,pendingPaymentId:null};
const pending='123e4567-e89b-42d3-a456-426614174000';
const props=()=>({
 onRefresh:jest.fn(),
 submitCheckout:jest.fn(async (_phone:string,id:string):Promise<PilotResult>=>({outcome:'accepted',paymentId:id})),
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
  const pay=screen.getByRole('button',{name:'Pay KSh 5.00 with M-Pesa'});
  expect(pay).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Your M-Pesa phone number'),{target:{value:'0712345678'}});
  expect(pay).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  expect(pay).toBeEnabled();
  expect(handlers.submitCheckout).not.toHaveBeenCalled();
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
  expect(screen.getByLabelText('Sample phone number')).toBeInTheDocument();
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
