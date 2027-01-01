import {startCustomRun} from '../run';
import {requiresManualMasterRoute,resolveManualPurchaseRoute} from '../../manual-trader/manual-master-transport.mjs';
import {requestBulkApi} from '../../bulk-trader/bulk-api-request';
import {createCustomPublicFeed} from '../public-tick-feed';
import {createCustomSettlementObserver} from '../settlement-observer';
jest.mock('@/services/trading-execution-errors',()=>({notifyTradingExecutionError:jest.fn()}));
jest.mock('../../bulk-trader/bulk-api-request',()=>({requestBulkApi:jest.fn()}));
jest.mock('../../bulk-trader/bulk-request-safety',()=>({acquireBulkRun:()=>true,releaseBulkRun:jest.fn(),classifyBulkFailure:()=>({status:'unconfirmed'})}));
jest.mock('../public-tick-feed',()=>({createCustomPublicFeed:jest.fn()}));
jest.mock('../settlement-observer',()=>({createCustomSettlementObserver:jest.fn()}));
jest.mock('@/services/trading-request-budget',()=>({tradingBudgetSnapshot:()=>({settlementWaitMs:0,nextPurchaseWaitMs:2300})}));

const flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
const setup=(overrides={},resolvePurchaseRoute,accountId='VRTC1',broadcasting=false)=>{
    let tick,sequence=0;
    const pending=[];
    const buy=()=>requestBulkApi.mock.calls.map(([arg])=>arg.payload).filter(p=>p.buy);
    requestBulkApi.mockReset();
    requestBulkApi.mockImplementation(({payload})=>{
        if(payload.balance)return Promise.resolve({balance:{currency:'USD',balance:100,loginid:accountId}});
        if(payload.buy)return Promise.resolve({buy:{contract_id:++sequence,buy_price:payload.price}});
        throw Error('Unexpected API request');
    });
    createCustomPublicFeed.mockImplementation((market,fn)=>{
        tick=()=>fn({symbol:market,epoch:Math.floor(Date.now()/1000),quote:123.45,pip_size:2});
        return {start:()=>Promise.resolve(),history:()=>Promise.resolve({}),close:jest.fn()};
    });
    createCustomSettlementObserver.mockReturnValue({
        waitFor:id=>new Promise(resolve=>pending.push(profit=>resolve({contract_id:Number(id),status:profit<0?'lost':'won',profit}))),
        dispose:jest.fn(),
    });
    const publish=jest.fn(),log=jest.fn(),save=jest.fn();
    const control=startCustomRun({api:{},accountId,currency:'USD',identitySafe:()=>true,simulated:false,
        config:{market:'R_100',type:'DIGITEVEN',digit:'5',ticks:'1',stake:'1',method:'martingale',multiplier:'2',alternate:'none',limit:'2',concurrent:false,...overrides},
        publish,save,log,resolvePurchaseRoute,broadcasting});
    return {control,buy,publish,log,save,tick:()=>tick(),settle:profit=>pending.shift()(profit)};
};
test('sequential recovery buys immediately after verified loss without another market tick',async()=>{
    const r=setup();
    await flush();expect(r.buy()).toHaveLength(0);
    r.tick();await flush();expect(r.buy()).toHaveLength(1);
    r.settle(-1);await flush();expect(r.buy()).toHaveLength(2);
    expect(r.buy()[1].price).toBe(2);
    r.settle(1);await flush();expect(r.buy()).toHaveLength(2);
});
test('stop loss prevents immediate continuation',async()=>{
    const r=setup({loss:'1'});
    await flush();r.tick();await flush();
    r.settle(-1);await flush();expect(r.buy()).toHaveLength(1);
});
test('manual stop during an open contract prevents a subsequent purchase',async()=>{
    const r=setup();
    await flush();r.tick();await flush();
    r.control.stop();r.settle(-1);await flush();expect(r.buy()).toHaveLength(1);
});

test('concurrent startup fills configured slots on one tick and refills on settlement',async()=>{
    const r=setup({concurrent:true,open:'3',limit:'5'});
    await flush();r.tick();await flush();
    expect(r.buy()).toHaveLength(3);
    r.tick();await flush();expect(r.buy()).toHaveLength(3);
    r.settle(-1);await flush();expect(r.buy()).toHaveLength(4);
    expect(r.buy()[3].price).toBe(2);
    r.settle(0.95);await flush();expect(r.buy()).toHaveLength(5);
    r.settle(0.95);r.settle(1);r.settle(0.95);await flush();
    expect(r.buy()).toHaveLength(5);
});
test('concurrent settlement hitting stop loss prevents refilling slots',async()=>{
    const r=setup({concurrent:true,open:'2',limit:'10',loss:'1'});
    await flush();r.tick();await flush();expect(r.buy()).toHaveLength(2);
    r.settle(-1);await flush();expect(r.buy()).toHaveLength(2);
    r.settle(0.95);await flush();expect(r.buy()).toHaveLength(2);
});
test('concurrent startup never reserves more than available balance',async()=>{
    const r=setup({concurrent:true,open:'3',limit:'3',stake:'60'});
    await flush();r.tick();await flush();expect(r.buy()).toHaveLength(1);
    r.control.stop();r.settle(-60);await flush();expect(r.buy()).toHaveLength(1);
});

test('journal reports confirmation and settlement timings without another market tick',async()=>{
    const r=setup({limit:'1'});
    await flush();r.tick();await flush();
    expect(r.log.mock.calls.some(([s])=>/buy confirmation \d+ms/.test(s))).toBe(true);
    r.settle(0.95);await flush();
    expect(r.log.mock.calls.some(([s])=>/settlement \d+ms after buy confirmation/.test(s))).toBe(true);
});
test('API throttle is visible in existing run status and journal',async()=>{
    const r=setup({limit:'1'});
    await flush();
    requestBulkApi.mockImplementationOnce(({payload,onThrottle})=>{
        onThrottle(2300);
        return Promise.resolve({buy:{contract_id:1,buy_price:payload.price}});
    });
    r.tick();await flush();
    expect(r.publish.mock.calls.some(([s])=>s.apiCooldownMs===2300&&s.status.includes('API cooldown'))).toBe(true);
    expect(r.log.mock.calls.some(([s])=>s.includes('API queue · buy'))).toBe(true);
    r.settle(0.95);await flush();
    expect(r.publish.mock.calls.at(-1)[0].queuedRequests).toBe(0);
});

test('demo master sends each sequential order via server with persisted distinct operation IDs, preserving recovery',async()=>{
    const orders=[];
    let r;
    const resolve=jest.fn(async()=>({kind:'server',isCurrent:()=>true,prepare:(payload,operationId)=>async()=>{
        expect(r.save.mock.calls.at(-1)[0]).toMatchObject({operationId,status:'buying'});
        orders.push({payload,operationId});
        return {buy:{contract_id:orders.length,buy_price:payload.price}};
    }}));
    r=setup({},resolve);
    await flush();r.tick();await flush();
    expect(orders).toHaveLength(1);expect(r.buy()).toHaveLength(0);
    r.settle(-1);await flush();expect(orders).toHaveLength(2);
    expect(orders[1].payload.price).toBe(2);
    expect(orders[1].operationId).not.toBe(orders[0].operationId);
    r.settle(1);await flush();
    expect(r.save.mock.calls.filter(([row])=>['won','lost'].includes(row.status)).map(([row])=>row.operationId)).toEqual(orders.map(o=>o.operationId));
    expect(resolve).toHaveBeenCalledTimes(2);
});
test('ambiguous server purchase stops the run without browser buy or retry',async()=>{
    const send=jest.fn(async()=>{throw Error('Server purchase could not be confirmed.');});
    const r=setup({},async()=>({kind:'server',isCurrent:()=>true,prepare:()=>send}));
    await flush();r.tick();await flush();r.tick();await flush();
    expect(send).toHaveBeenCalledTimes(1);expect(r.buy()).toHaveLength(0);
    expect(r.save.mock.calls.at(-1)[0]).toMatchObject({status:'unconfirmed',operationId:expect.any(String)});
    expect(r.publish.mock.calls.at(-1)[0].running).toBe(false);
});
test('route failure and malformed server preparation block browser buys',async()=>{
    for(const resolve of [async()=>{throw Error('Demo purchase route unavailable');},async()=>({kind:'server',isCurrent:()=>true,prepare:()=>undefined})]){
        const r=setup({},resolve);
        await flush();r.tick();await flush();
        expect(r.buy()).toHaveLength(0);expect(r.publish.mock.calls.at(-1)[0].running).toBe(false);
    }
});
test('verified demo follower keeps its direct buy route',async()=>{
    const r=setup({limit:'1'},async()=>({kind:'direct',isCurrent:()=>true}));
    await flush();r.tick();await flush();expect(r.buy()).toHaveLength(1);
    r.settle(.95);await flush();
});
test('concurrent demo master lanes persist distinct operation IDs and respect the configured limit',async()=>{
    const orders=[];
    const r=setup({concurrent:true,open:'2',limit:'3'},async()=>({kind:'server',isCurrent:()=>true,prepare:(payload,operationId)=>async()=>{
        orders.push({payload,operationId});return {buy:{contract_id:orders.length,buy_price:payload.price}};
    }}));
    await flush();r.tick();await flush();expect(orders).toHaveLength(2);
    r.settle(-1);await flush();expect(orders).toHaveLength(3);
    r.settle(.95);r.settle(.95);await flush();
    expect(new Set(orders.map(o=>o.operationId)).size).toBe(3);
    expect(r.buy()).toHaveLength(0);
});

test('real custom master uses the authenticated real execution route for distinct recovery orders',async()=>{
    const accountId='CR100',sent=[];
    let r;
    const fetcher=jest.fn(async(path,options)=>{
        const body=JSON.parse(options.body);
        expect(options.headers.Authorization).toBe('Bearer fixture-token');
        if(path.endsWith('/role'))return {ok:true,json:async()=>({success:true,enabled:true,executionEnabled:false,
            accountId,accountType:'real',role:'master',manualRealMasterOrderEnabled:true})};
        expect(path).toBe('/api/copy-trading/real-master-order');
        expect(body).toMatchObject({accountId,accountType:'real',simulated:false});
        expect(r.save.mock.calls.at(-1)[0]).toMatchObject({operationId:body.operationId,status:'buying'});
        sent.push(body);
        return {ok:true,json:async()=>({success:true,accountId,accountType:'real',operationId:body.operationId,
            currency:'USD',buyPrice:body.payload.price,contractId:String(700+sent.length),transactionId:String(800+sent.length),
            purchaseResponseCorrelated:true,brokerContractVerified:true,retryAllowed:false,copyExecutionAuthorized:false})};
    });
    expect(requiresManualMasterRoute({realEnabled:'true',mode:'real',simulated:false})).toBe(true);
    expect(requiresManualMasterRoute({realEnabled:'true',mode:'real',simulated:true})).toBe(false);
    const resolve=({canSend,canReceive})=>resolveManualPurchaseRoute({accountId,mode:'real',canSend,canReceive,
        getSessionToken:()=> 'fixture-token',fetcher});
    r=setup({},resolve,accountId);
    await flush();r.tick();await flush();
    expect(sent).toHaveLength(1);expect(r.buy()).toHaveLength(0);
    r.settle(-1);await flush();
    expect(sent).toHaveLength(2);expect(sent[1].payload.price).toBe(2);
    expect(sent[0].operationId).not.toBe(sent[1].operationId);
    r.settle(1);await flush();
    expect(r.buy()).toHaveLength(0);
    expect(r.save.mock.calls.filter(([row])=>['won','lost'].includes(row.status)).map(([row])=>row.operationId)).toEqual(sent.map(b=>b.operationId));
});
test('unknown real master confirmation never falls back and stops the custom run',async()=>{
    const accountId='CR100';
    const fetcher=jest.fn(async(path)=>path.endsWith('/role')?{ok:true,json:async()=>({success:true,enabled:true,
        executionEnabled:false,accountId,accountType:'real',role:'master',manualRealMasterOrderEnabled:true})}:{ok:false});
    const r=setup({},({canSend,canReceive})=>resolveManualPurchaseRoute({accountId,mode:'real',canSend,canReceive,
        getSessionToken:()=> 'fixture-token',fetcher}),accountId);
    await flush();r.tick();await flush();r.tick();await flush();
    expect(fetcher.mock.calls.filter(([path])=>path.endsWith('/real-master-order'))).toHaveLength(1);
    expect(r.buy()).toHaveLength(0);
    expect(r.save.mock.calls.at(-1)[0]).toMatchObject({status:'unconfirmed',operationId:expect.any(String)});
    expect(r.publish.mock.calls.at(-1)[0].running).toBe(false);
});

test('broadcast startup overlaps balance with discovery and cannot buy until both are ready', async () => {
    let release;
    const lookup = new Promise(resolve => { release = resolve; });
    const send = jest.fn(async () => ({ buy: { contract_id: 42, buy_price: 1 } }));
    const resolve = jest.fn(async ({ canSend }) => {
        await lookup;
        return { kind: 'server', isCurrent: canSend, prepare: () => send };
    });
    const r = setup({ limit: '1' }, resolve, 'VRTC1', true);
    expect(requestBulkApi.mock.calls[0][0].payload).toEqual({ balance: 1 });
    expect(resolve).toHaveBeenCalledTimes(1);
    r.tick();
    await flush();
    expect(send).not.toHaveBeenCalled();
    release();
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(r.buy()).toHaveLength(0);
    r.settle(1);
    await flush();
    expect(r.log.mock.calls.some(([line]) => line.includes('routing and preparation'))).toBe(true);
});

test('stopping during discovery or receiving a direct route blocks the broadcast run', async () => {
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    const send = jest.fn();
    const r = setup({}, () => pending, 'VRTC1', true);
    r.tick();
    r.control.stop();
    release({ kind: 'server', isCurrent: () => true, prepare: () => send });
    await flush();
    expect(send).not.toHaveBeenCalled();
    expect(r.buy()).toHaveLength(0);
    const direct = setup({}, async () => ({ kind: 'direct', isCurrent: () => true }), 'VRTC1', true);
    await flush();
    direct.tick();
    await flush();
    expect(direct.buy()).toHaveLength(0);
    expect(direct.publish.mock.calls.at(-1)[0].running).toBe(false);
});
