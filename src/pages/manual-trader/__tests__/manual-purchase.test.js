import {makeManualOrder,purchaseManualContract,executeManualTrade} from '../manual-purchase';
import {requestBulkApi} from '../../bulk-trader/bulk-api-request';
import {makeBulkRequestError} from '../../bulk-trader/bulk-request-safety';
jest.mock('../../bulk-trader/bulk-api-request',()=>({requestBulkApi:jest.fn()}));

const settings={amount:'2.50',duration:'1',unit:'t',digit:5};
const config={family:'even',action:'Even',market:'R_100',currency:'USD',settings};
const setup=()=>({ ...config,api:{connection:{readyState:1},send:jest.fn()},accountId:'VRTC100',identitySafe:()=>true,records:[],save:jest.fn(),localId:'manual:1'});
beforeEach(()=>jest.clearAllMocks());

test.each([['even','Odd','DIGITODD'],['matches','Matches','DIGITMATCH'],['matches','Differs','DIGITDIFF'],['over','Over','DIGITOVER'],['over','Under','DIGITUNDER'],['rise','Fall','PUT']])('maps %s %s to %s',(family,action,type)=>{
    const order=makeManualOrder({...config,family,action});
    expect(order.payload).toMatchObject({buy:'1',price:2.5,parameters:{contract_type:type,amount:2.5,basis:'stake',underlying_symbol:'R_100',duration_unit:'t'}});
    if(['matches','over'].includes(family))expect(order.payload.parameters.barrier).toBe('5');
    else expect(order.payload.parameters).not.toHaveProperty('barrier');
});
test('rejects invalid barrier, unsupported family and invalid amount',()=>{
    expect(()=>makeManualOrder({...config,family:'over',action:'Over',settings:{...settings,digit:9}})).toThrow();
    expect(()=>makeManualOrder({...config,family:'touch',action:'Touch'})).toThrow();
    expect(()=>makeManualOrder({...config,settings:{...settings,amount:'0'}})).toThrow();
});
test('direct purchase persists buying first and uses immediate-only budget',async()=>{
    const args=setup();
    requestBulkApi.mockImplementationOnce(async request=>{
        expect(args.save).toHaveBeenCalledWith(expect.objectContaining({status:'buying'}));
        expect(request.payload.buy).toBe('1');
        expect(request.immediateOnly).toBe(true);
        return {buy:{contract_id:123,buy_price:2.5}};
    });
    expect(await purchaseManualContract(args)).toMatchObject({contractId:'123',status:'open',price:2.5});
    expect(requestBulkApi).toHaveBeenCalledTimes(1);
});
test('unconfirmed buy is never retried',async()=>{
    requestBulkApi.mockRejectedValueOnce(makeBulkRequestError('timeout',{kind:'timeout',dispatched:true,requestType:'buy'}));
    expect(await purchaseManualContract(setup())).toMatchObject({status:'unconfirmed'});
    expect(requestBulkApi).toHaveBeenCalledTimes(1);
});
test('unresolved rows, disconnected identity or failed record writes prevent requests',async()=>{
    await expect(purchaseManualContract({...setup(),records:[{status:'unconfirmed'}]})).rejects.toThrow();
    await expect(purchaseManualContract({...setup(),identitySafe:()=>false})).rejects.toThrow();
    await expect(purchaseManualContract({...setup(),save:()=>{throw Error('storage unavailable');}})).rejects.toThrow();
    expect(requestBulkApi).not.toHaveBeenCalled();
});
test('simulator uses its verified proposal route instead of direct buy',async()=>{
    requestBulkApi.mockResolvedValueOnce({proposal:{id:'sim-quote',ask_price:2.5},subscription:{id:'sim-sub'}}).mockResolvedValueOnce({buy:{contract_id:124,buy_price:2.5}});
    const args={...setup(),simulated:true};
    expect(await purchaseManualContract(args)).toMatchObject({contractId:'124',status:'open',simulated:true});
    expect(requestBulkApi.mock.calls[0][0].payload).toMatchObject({proposal:1});
    expect(requestBulkApi.mock.calls[1][0].payload).toEqual({buy:'sim-quote',price:2.5});
    expect(args.api.send).toHaveBeenCalledWith({forget:'sim-sub'});
});
test('account lock prevents a second simultaneous purchase',async()=>{
    let resolve;
    requestBulkApi.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
    const first=purchaseManualContract(setup());
    await expect(purchaseManualContract({...setup(),localId:'manual:2'})).rejects.toThrow('Another trader');
    resolve({buy:{contract_id:125,buy_price:2.5}});
    await first;
    expect(requestBulkApi).toHaveBeenCalledTimes(1);
});

function streamingSetup(){
    const listeners=new Set();
    const args=setup();
    args.api.onMessage=()=>({subscribe:fn=>{listeners.add(fn);return {unsubscribe:()=>listeners.delete(fn)};}});
    const emit=contract=>{for(const fn of listeners)fn({data:{msg_type:'proposal_open_contract',proposal_open_contract:contract}});};
    return {args,emit,listeners};
}
test('stream settlement received before buy acknowledgement is captured without polling',async()=>{
    const {args,emit,listeners}=streamingSetup();
    requestBulkApi.mockImplementationOnce(async()=>{
        emit({contract_id:900,status:'won',profit:2,entry_spot:12.34,exit_spot:12.36});
        return {buy:{contract_id:900,buy_price:2.5}};
    });
    expect(await executeManualTrade(args)).toMatchObject({contractId:'900',status:'won',profit:2,payout:4.5,entrySpot:12.34,exitSpot:12.36});
    expect(args.save.mock.calls.map(([row])=>row.status)).toEqual(['buying','open','won']);
    expect(requestBulkApi).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
});
test('ignores unrelated and open events, retains account lock until matching settlement',async()=>{
    const {args,emit,listeners}=streamingSetup();
    requestBulkApi.mockResolvedValueOnce({buy:{contract_id:901,buy_price:2.5}});
    const pending=executeManualTrade(args);
    await Promise.resolve();
    emit({contract_id:902,status:'won',profit:9});
    emit({contract_id:901,status:'open',profit:0});
    await expect(purchaseManualContract({...setup(),localId:'manual:second'})).rejects.toThrow('Another trader');
    emit({contract_id:901,status:'lost',profit:-2.5,payout:4.5});
    expect(await pending).toMatchObject({contractId:'901',status:'lost',profit:-2.5,payout:0});
    expect(requestBulkApi).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
});
test('identity loss marks a known purchase unconfirmed instead of inventing an outcome',async()=>{
    jest.useFakeTimers();
    try{
        const {args,listeners}=streamingSetup();
        let valid=true;
        args.identitySafe=()=>valid;
        requestBulkApi.mockResolvedValueOnce({buy:{contract_id:903,buy_price:2.5}});
        const pending=executeManualTrade(args);
        await Promise.resolve();
        valid=false;
        jest.advanceTimersByTime(1000);
        expect(await pending).toMatchObject({contractId:'903',status:'unconfirmed',profit:null});
        expect(requestBulkApi).toHaveBeenCalledTimes(1);
        expect(listeners.size).toBe(0);
    }finally{jest.useRealTimers();}
});

test('server route persists the operation before sending, retains existing reporting and sends no browser buy',async()=>{
    const {args,emit,listeners}=streamingSetup();
    const operationId='11111111-2222-4333-8444-555555555555';
    args.localId=operationId;
    const send=jest.fn(async()=>{
        expect(args.save).toHaveBeenCalledWith(expect.objectContaining({localId:operationId,status:'buying'}));
        emit({contract_id:905,status:'won',profit:2});
        return {buy:{contract_id:'905',buy_price:2.5}};
    });
    const prepare=jest.fn(()=>send);
    args.resolvePurchaseRoute=jest.fn(async()=>({kind:'server',isCurrent:()=>true,prepare}));
    expect(await executeManualTrade(args)).toMatchObject({contractId:'905',status:'won',profit:2});
    expect(prepare).toHaveBeenCalledWith(expect.objectContaining({buy:'1',price:2.5}),operationId);
    expect(args.save.mock.calls.map(([r])=>r.status)).toEqual(['buying','open','won']);
    expect(send).toHaveBeenCalledTimes(1);expect(requestBulkApi).not.toHaveBeenCalled();expect(listeners.size).toBe(0);
});
test('server failure cannot trigger direct buy; order remains unconfirmed',async()=>{
    const args=setup(),send=jest.fn(async()=>{throw Error('Server purchase could not be confirmed.');});
    args.resolvePurchaseRoute=async()=>({kind:'server',isCurrent:()=>true,prepare:()=>send});
    expect(await purchaseManualContract(args)).toMatchObject({status:'unconfirmed'});
    expect(send).toHaveBeenCalledTimes(1);expect(requestBulkApi).not.toHaveBeenCalled();
});
test('unavailable or malformed route blocks before record or socket buy; verified follower retains direct path',async()=>{
    for(const route of [null,{kind:'server',isCurrent:()=>true,prepare:()=>undefined},{kind:'direct',isCurrent:()=>false}]){
        const args=setup();
        await expect(purchaseManualContract({...args,resolvePurchaseRoute:async()=>route})).rejects.toThrow();
        expect(args.save).not.toHaveBeenCalled();
    }
    expect(requestBulkApi).not.toHaveBeenCalled();
    requestBulkApi.mockResolvedValueOnce({buy:{contract_id:906,buy_price:2.5}});
    expect(await purchaseManualContract({...setup(),resolvePurchaseRoute:async()=>({kind:'direct',isCurrent:()=>true})})).toMatchObject({status:'open',contractId:'906'});
    expect(requestBulkApi).toHaveBeenCalledTimes(1);
});
