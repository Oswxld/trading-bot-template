import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    beginBotMasterPurchase, clearBotMasterSettlement, isBotMasterSettlement, matchesBotMasterContract,
    normalizeBotMasterPayload, readBotMasterPending, recordBotMasterReceipt, resolveBotMasterRoute,
    observeBotMasterQuote, prepareBotMasterQuote, clearBotMasterUnsent,
} from '../../src/external/bot-skeleton/services/tradeEngine/trade/bot-master-routing.mjs';

const accountId = 'DOT123', operationId = '12345678-1234-4234-8234-123456789abc';
const payload = { buy:'1', price:.5, parameters:{ amount:.5, basis:'stake', contract_type:'DIGITOVER',
    currency:'USD', duration:2, duration_unit:'t', underlying_symbol:'R_100', barrier:4, selected_tick:4, multiplier:undefined } };
const storage = () => {
    const items = new Map();
    return { getItem:k=>items.has(k)?items.get(k):null, setItem:(k,v)=>items.set(k,v), removeItem:k=>items.delete(k) };
};

test('shared Blockly direct purchase preserves supported terms, canonicalizes only redundant digit selection',()=>{
    const normalized=normalizeBotMasterPayload(payload);
    assert.deepEqual(normalized,{ ...payload, parameters:{amount:.5,basis:'stake',contract_type:'DIGITOVER',currency:'USD',
        duration:2,duration_unit:'t',underlying_symbol:'R_100',barrier:'4'}});
    const e={...payload,parameters:{...payload.parameters,contract_type:'DIGITEVEN',barrier:undefined,selected_tick:undefined}};
    assert.equal(normalizeBotMasterPayload(e).parameters.contract_type,'DIGITEVEN');
});

test('barrier-free Rise/Fall Blockly orders retain exact direction and tick duration',()=>{
    for(const contract_type of ['CALL','PUT']){
        const p={...payload.parameters,contract_type,duration:5,barrier:undefined,selected_tick:undefined};
        const normalized=normalizeBotMasterPayload({...payload,parameters:p});
        assert.equal(normalized.parameters.contract_type,contract_type);
        assert.equal(normalized.parameters.duration,5);
        assert.equal(Object.hasOwn(normalized.parameters,'barrier'),false);
        assert.equal(Object.hasOwn(normalized.parameters,'selected_tick'),false);
        assert.throws(()=>normalizeBotMasterPayload({...payload,parameters:{...p,barrier:'123.45'}}),
            {code:'CopyMasterOrderBlocked'});
        const storageFixture=storage();
        const record=recordBotMasterReceipt(storageFixture,beginBotMasterPurchase(storageFixture,accountId,operationId,normalized),
            {contract_id:123,transaction_id:456,buy_price:.5});
        // The broker may report its actual entry barrier for Rise/Fall.
        const settlement={contract_id:123,transaction_ids:{buy:456,sell:789},currency:'USD',buy_price:.5,sell_price:0,
            profit:-.5,contract_type,underlying_symbol:'R_100',barrier:'123.45',is_sold:1};
        assert.equal(clearBotMasterSettlement(storageFixture,record,{...settlement,contract_type:contract_type==='CALL'?'PUT':'CALL'}),false);
        assert.equal(clearBotMasterSettlement(storageFixture,record,settlement),true);
    }
});

test('unsupported bot contract, payout basis, duration or extra price semantics cannot be silently converted',()=>{
    for(const patch of [
        {contract_type:'CALL'},{contract_type:'MULTUP'},{basis:'payout'},{duration:11},{duration_unit:'m'},{selected_tick:5},
        {barrier:9,selected_tick:9},{app_markup_percentage:3},{limit_order:{stop_loss:1}},{multiplier:10},
        {contract_type:'DIGITEVEN'},{amount:'0.50'},
    ]) assert.throws(()=>normalizeBotMasterPayload({...payload,parameters:{...payload.parameters,...patch}}),
        {code:'CopyMasterOrderBlocked'});
});

test('pending master operation survives an unknown receipt, account-scoped lock prevents another order',()=>{
    const s=storage();
    const record=beginBotMasterPurchase(s,accountId,operationId,payload);
    assert.equal(record.status,'buying');
    assert.deepEqual(readBotMasterPending(s,accountId),record);
    assert.equal(readBotMasterPending(s,'OTHER'),null);
    assert.throws(()=>beginBotMasterPurchase(s,accountId,operationId,payload),{code:'CopyMasterOrderBlocked'});
    assert.throws(()=>recordBotMasterReceipt(s,record,{contract_id:123,transaction_id:456,buy_price:.6}));
    assert.equal(readBotMasterPending(s,accountId).status,'buying');
});

test('actual receipt and exact settlement reconcile the lock, mismatched or partial updates cannot',()=>{
    const s=storage(), pending=beginBotMasterPurchase(s,accountId,operationId,payload);
    const record=recordBotMasterReceipt(s,pending,{contract_id:123,transaction_id:456,buy_price:.5});
    const contract={ contract_id:123,transaction_ids:{buy:456,sell:789},currency:'USD',buy_price:.5,
        sell_price:0,profit:-.5,contract_type:'DIGITOVER',underlying_symbol:'R_100',barrier:'4',is_sold:1 };
    assert.equal(record.contractId,123);
    assert.equal(matchesBotMasterContract(record,{...contract,is_sold:0}),true);
    for(const patch of [{is_sold:0},{contract_id:124},{transaction_ids:{buy:457,sell:789}},{currency:'EUR'},
        {barrier:'5'},{buy_price:.6},{profit:null},{sell_price:.2},{transaction_ids:{buy:456}}]){
        assert.equal(isBotMasterSettlement(record,{...contract,...patch}),false);
        assert.equal(clearBotMasterSettlement(s,record,{...contract,...patch}),false);
    }
    assert.equal(clearBotMasterSettlement(s,record,contract),true);
    assert.equal(readBotMasterPending(s,accountId),null);
    assert.equal(clearBotMasterSettlement(s,record,contract),false);
});

test('verified broker mode chooses the matching master route, non-enabled mode stays direct',async()=>{
    for(const mode of ['demo','real']){
        let resolved=0;
        const account={account_id:accountId,account_type:mode,currency:'USD'};
        const opts={enabled:'true',realEnabled:'true',accountId,currency:'USD',getSessionToken:()=> 'fixture',
            fetchAccounts:async()=>[account],canSend:()=>true,canReceive:()=>true,
            resolveRoute:async input=>{resolved++;assert.equal(input.mode,mode);return {kind:'server'};}};
        assert.equal((await resolveBotMasterRoute(opts)).kind,'server');
        assert.equal(resolved,1);
        assert.equal((await resolveBotMasterRoute({...opts,enabled:mode==='demo'?'false':'true',realEnabled:mode==='real'?'false':'true'})).kind,'direct');
        assert.equal(resolved,1);
        for(const items of [[],[account,account],[{...account,currency:'EUR'}],[{...account,account_type:'unknown'}]])
            await assert.rejects(resolveBotMasterRoute({...opts,fetchAccounts:async()=>items}),{code:'CopyMasterOrderBlocked'});
        assert.equal(resolved,1);
    }
});

test('account changes while mode is resolving prevent direct and server dispatch',async()=>{
    let active=true;
    await assert.rejects(resolveBotMasterRoute({enabled:'true',accountId,currency:'USD',getSessionToken:()=> 'fixture',
        fetchAccounts:async()=>{active=false;return [{account_id:accountId,account_type:'demo',currency:'USD'}]},
        canSend:()=>active,canReceive:()=>active,resolveRoute:async()=>assert.fail('must not resolve route')}),
        {code:'CopyMasterOrderBlocked'});
});

const now=1800000000000, api={}, socket={};
const pass={contract_type:'DIGITOVER',purchase_reference:'fixture-reference'};
const qMessage=(parameters,patch={})=>({ msg_type:'proposal',echo_req:{proposal:1,passthrough:pass,...parameters},
    passthrough:pass,proposal:{id:'fixture-proposal',ask_price:'0.50',payout:'0.95',...patch} });
const quoteIdentity={accountId,currency:'USD',api,socket,quotedAt:now};
const tick={symbol:'R_100',epoch:now/1000,quote:123.45,api,socket};

test('master bot captures exact selected stake or payout proposal and authorizes only its actual ask',()=>{
    for(const basis of ['stake','payout']){
        const amount=basis==='stake'?.5:.95;
        const order={...payload,price:amount,parameters:{...payload.parameters,basis,amount}};
        const observation=observeBotMasterQuote(qMessage(order.parameters),quoteIdentity);
        assert.ok(observation);
        const plan=prepareBotMasterQuote({observation,tick,currentOrder:order,...quoteIdentity,now});
        assert.equal(plan.payload.price,.5);
        assert.equal(plan.payload.parameters.basis,'stake');
        assert.equal(plan.payload.parameters.amount,.5);
        assert.equal(plan.payload.parameters.duration,2);
        assert.equal(plan.payload.parameters.barrier,'4');
        assert.deepEqual(plan.quote,{ask:.5,payout:.95,quotedAt:now,tickEpoch:now/1000,spot:123.45,...(basis==='payout'?{requestedPayout:.95}:{})});
    }
});

test('master bot rejects missing/changed quote terms, stale tick, currency, account and socket',()=>{
    const observation=observeBotMasterQuote(qMessage(payload.parameters),quoteIdentity);
    assert.ok(observation);
    const input={observation,tick,currentOrder:payload,...quoteIdentity,now};
    for(const patch of [{observation:null},{now:now+4001},{now:now+2000},{tick:{...tick,symbol:'R_50'}},
        {tick:{...tick,socket:{}}},{accountId:'other'},{currency:'EUR'},{socket:{}},
        {currentOrder:{...payload,parameters:{...payload.parameters,barrier:'5',selected_tick:'5'}}},
        {currentOrder:{...payload,price:.6,parameters:{...payload.parameters,amount:.6}}}]){
        assert.throws(()=>prepareBotMasterQuote({...input,...patch}),{code:'CopyMasterOrderBlocked'});
    }
    assert.equal(observeBotMasterQuote(qMessage({...payload.parameters,basis:'payout',amount:1}),quoteIdentity),null);
    assert.equal(observeBotMasterQuote(qMessage(payload.parameters,{ask_price:.49}),quoteIdentity),null);
    assert.equal(observeBotMasterQuote({...qMessage(payload.parameters),passthrough:{...pass,purchase_reference:'other'}},quoteIdentity),null);
    assert.equal(observeBotMasterQuote(qMessage({...payload.parameters,limit_order:{stop_loss:1}}),quoteIdentity),null);
});

test('known-unsent quote can clear only the matching buying marker, not a different or open order',()=>{
    const s=storage(), pending=beginBotMasterPurchase(s,accountId,operationId,payload);
    assert.equal(clearBotMasterUnsent(s,{...pending,operationId:'different'}),false);
    assert.equal(clearBotMasterUnsent(s,pending),true);
    assert.equal(readBotMasterPending(s,accountId),null);
    const next=beginBotMasterPurchase(s,accountId,operationId,payload);
    recordBotMasterReceipt(s,next,{contract_id:1,transaction_id:2,buy_price:.5});
    assert.equal(clearBotMasterUnsent(s,next),false);
    assert.equal(readBotMasterPending(s,accountId).status,'open');
});
