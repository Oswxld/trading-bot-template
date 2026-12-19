import { createCustomSettlementObserver } from '../settlement-observer';

const closed=(id,profit=0.95)=>({contract_id:id,status:profit>=0?'won':'lost',profit});
const setup=()=>{
    let receive;
    const unsubscribe=jest.fn();
    const api={onMessage:()=>({subscribe:fn=>{receive=fn;return {unsubscribe};}})};
    const request=jest.fn();
    const identitySafe=jest.fn(()=>true);
    const observer=createCustomSettlementObserver({api,identitySafe,request});
    const emit=contract=>receive({data:{msg_type:'proposal_open_contract',proposal_open_contract:contract}});
    return {observer,emit,request,identitySafe,unsubscribe};
};
afterEach(()=>jest.useRealTimers());
test('verified stream settlement resolves before fallback and ignores unrelated or open contracts',async()=>{
    jest.useFakeTimers();
    const {observer,emit,request,unsubscribe}=setup();
    const pending=observer.waitFor('123',2000);
    emit(closed(999));emit({contract_id:123,status:'open',profit:0});
    const result=closed(123);
    emit(result);
    await expect(pending).resolves.toEqual(result);
    jest.advanceTimersByTime(5000);
    expect(request).not.toHaveBeenCalled();
    observer.dispose();expect(unsubscribe).toHaveBeenCalledTimes(1);
});
test('buffers a verified close received before the buy acknowledgment',async()=>{
    const {observer,emit,request}=setup();
    const result=closed(123,-1);emit(result);
    await expect(observer.waitFor('123',2000)).resolves.toEqual(result);
    expect(request).not.toHaveBeenCalled();observer.dispose();
});
test('fallback verifies a missed streamed settlement',async()=>{
    jest.useFakeTimers();
    const {observer,request}=setup();
    const result=closed(123);
    request.mockResolvedValue({proposal_open_contract:result});
    const pending=observer.waitFor('123',1000);
    jest.advanceTimersByTime(1000);
    await expect(pending).resolves.toEqual(result);
    expect(request).toHaveBeenCalledTimes(1);observer.dispose();
});
test('a streamed close wins while a fallback request is in flight',async()=>{
    jest.useFakeTimers();
    const {observer,request,emit}=setup();
    let reply;request.mockReturnValue(new Promise(resolve=>{reply=resolve;}));
    const pending=observer.waitFor('123',1000);
    jest.advanceTimersByTime(1000);
    const result=closed(123);emit(result);
    await expect(pending).resolves.toEqual(result);
    expect(request.mock.calls[0][1]()).toBe(false);
    reply({proposal_open_contract:result});await Promise.resolve();
    jest.advanceTimersByTime(5000);
    expect(request).toHaveBeenCalledTimes(1);observer.dispose();
});
test('changed account cannot settle a run from stream data',async()=>{
    jest.useFakeTimers();
    const {observer,request,emit,identitySafe}=setup();
    const pending=expect(observer.waitFor('123',1000)).rejects.toThrow('Settlement unavailable');
    identitySafe.mockReturnValue(false);emit(closed(123));
    jest.advanceTimersByTime(1000);await pending;
    expect(request).not.toHaveBeenCalled();observer.dispose();
});
