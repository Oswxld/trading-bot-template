import {acquireSharedSettlementStream} from '../shared-settlement-stream';
import {createSettlementObserver} from '../../../features/digit-analyzer/services/analysis-live-settlement';
const fixture=()=>{
 const callbacks=new Set(),socket={readyState:1,addEventListener:jest.fn(),removeEventListener:jest.fn()};
 const api={connection:socket,onMessage:()=>({subscribe:fn=>{callbacks.add(fn);return {unsubscribe:()=>callbacks.delete(fn)};}})};
 return {api,socket,emit:data=>callbacks.forEach(fn=>fn({data}))};
};
const ack=(payload,id)=>({req_id:id,echo_req:{...payload},subscription:{id:'owned-stream'}});
const flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
describe('account-wide settlement stream ownership',()=>{
 it('opens once, shares one stream, forgets only its owned ID on final release',async()=>{
  const {api}=fixture(),identity=()=>true;
  const request=jest.fn(async(p,id)=>ack(p,id)),forget=jest.fn(async()=>({forget:1}));
  const a=acquireSharedSettlementStream(api,identity,request,forget);
  const b=acquireSharedSettlementStream(api,identity,request,forget);
  await a.ready;await b.ready;
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0]).toEqual({proposal_open_contract:1,subscribe:1});
  expect(a.status()).toBe('active');
  a.close();await flush();expect(forget).not.toHaveBeenCalled();
  b.close();await flush();expect(forget).toHaveBeenCalledTimes(1);
  expect(forget.mock.calls[0][0]).toBe('owned-stream');
 });
 it('does not forget unrelated subscriptions; late matching acknowledgement is retired once',async()=>{
  const {api,emit}=fixture(),identity=()=>true;
  let reqId,payload;
  const request=jest.fn(async(p,id)=>{payload=p;reqId=id;throw Error('timeout');});
  const forget=jest.fn(async()=>({forget:1}));
  const a=acquireSharedSettlementStream(api,identity,request,forget);await a.ready;
  expect(a.status()).toBe('awaiting-stream');a.close();
  emit({...ack(payload,reqId+1),subscription:{id:'not-ours'}});await flush();
  expect(forget).not.toHaveBeenCalled();
  expect(acquireSharedSettlementStream(api,identity,request,forget)).toBeNull();
  emit(ack(payload,reqId));emit(ack(payload,reqId));await flush();
  expect(forget).toHaveBeenCalledTimes(1);
 });
});
describe('stream-first settlement verification',()=>{
 beforeEach(()=>jest.useFakeTimers());
 afterEach(()=>jest.useRealTimers());
 const closed={contract_id:101,status:'won',profit:'2.10',exit_spot:'123.45',exit_spot_time:100};
 it('accepts exact pushed close and spends no lookup requests',async()=>{
  const {api,emit}=fixture();
  const observer=createSettlementObserver(api,()=>true,{streamActive:()=>true});
  const request=jest.fn(async()=>({proposal_open_contract:closed}));
  const p=observer.waitFor('101',request,12000);
  emit({msg_type:'proposal_open_contract',subscription:{id:'s'},proposal_open_contract:{...closed,contract_id:102}});
  jest.advanceTimersByTime(4000);await flush();expect(request).not.toHaveBeenCalled();
  emit({msg_type:'proposal_open_contract',subscription:{id:'s'},proposal_open_contract:closed});
  jest.advanceTimersByTime(100);await expect(p).resolves.toEqual(closed);
  expect(observer.diagnostics()).toMatchObject({subscriptionConfirmations:1,lookupAttempts:0});
  observer.close();
 });
 it('falls back to a known-ID lookup when no pushed settlement arrives',async()=>{
  const {api}=fixture();
  const observer=createSettlementObserver(api,()=>true,{streamActive:()=>true});
  const request=jest.fn(async()=>({proposal_open_contract:closed}));
  const p=observer.waitFor('101',request,12000);
  jest.advanceTimersByTime(6100);await flush();
  await expect(p).resolves.toEqual(closed);
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][1]).toEqual({proposal_open_contract:1,contract_id:101});
  expect(observer.diagnostics()).toMatchObject({subscriptionConfirmations:0,lookupAttempts:1,lookupConfirmations:1});
  observer.close();
 });
});
