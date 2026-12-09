import {createSettlementObserver} from '../services/analysis-live-settlement';
const mock=()=>{
 const listeners=new Set(),api={connection:{readyState:1},onMessage:()=>({subscribe:fn=>{listeners.add(fn);return {unsubscribe:()=>listeners.delete(fn)};}})};
 return {api,listeners,emit:data=>listeners.forEach(fn=>fn({data}))};
};
const closed=id=>({msg_type:'proposal_open_contract',proposal_open_contract:{contract_id:id,status:'won',profit:.4,is_sold:1}});
beforeEach(()=>{jest.useFakeTimers();jest.setSystemTime(new Date('2026-11-11T00:00:00Z'));});
afterEach(()=>jest.useRealTimers());
it('captures a verified early settlement before the acknowledgement without making any request',async()=>{
 const b=mock(),o=createSettlementObserver(b.api,()=>true),request=jest.fn();
 b.emit(closed(123));
 await expect(o.waitFor('123',request)).resolves.toMatchObject({contract_id:123,profit:.4});
 expect(request).not.toHaveBeenCalled();o.close();expect(b.listeners.size).toBe(0);
});
it('uses one stream listener and prioritizes sell notifications without treating them as P/L',async()=>{
 const b=mock(),a=createSettlementObserver(b.api,()=>true),o=createSettlementObserver(b.api,()=>true);
 expect(b.listeners.size).toBe(1);
 const request=jest.fn(async()=>closed(123));
 const result=o.waitFor('123',request);
 b.emit({msg_type:'transaction',transaction:{action:'sell',contract_id:123}});
 await jest.advanceTimersByTimeAsync(1499);expect(request).not.toHaveBeenCalled();
 await jest.advanceTimersByTimeAsync(101);expect(request).toHaveBeenCalledTimes(1);
 await expect(result).resolves.toMatchObject({contract_id:123});
 a.close();o.close();expect(b.listeners.size).toBe(0);
});
it('accepts a verified live close even when status request is waiting for budget',async()=>{
 const b=mock(),o=createSettlementObserver(b.api,()=>true),request=jest.fn(()=>new Promise(()=>{}));
 const result=o.waitFor('123',request);
 await jest.advanceTimersByTimeAsync(3600);expect(request).toHaveBeenCalledTimes(1);
 b.emit(closed(123));await jest.advanceTimersByTimeAsync(100);
 await expect(result).resolves.toMatchObject({contract_id:123});o.close();
});
it('never accepts results on a replaced socket',async()=>{
 const b=mock(),o=createSettlementObserver(b.api,()=>true);
 const result=o.waitFor('123',jest.fn());
 b.api.connection={readyState:1};b.emit(closed(123));await jest.advanceTimersByTimeAsync(100);
 await expect(result).resolves.toBeNull();o.close();
});
