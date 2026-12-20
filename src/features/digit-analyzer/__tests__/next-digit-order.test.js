import { requestBulkApi } from '@/pages/bulk-trader/bulk-api-request';
import { placeNextDigitMatch, preflightNextDigitAccount, prepareNextDigitBatchQuotes } from '../services/next-digit-order';

jest.mock('@/pages/bulk-trader/bulk-api-request', () => ({
    requestBulkApi: jest.fn(),
}));

const api = { connection: { readyState: 1 } };
const request = jest.mocked(requestBulkApi);
const always = () => true;

describe('Deriv next-digit execution adapter', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('verifies the genuine DIGITMATCH contract offer and matching account balance', async () => {
        request
            .mockResolvedValueOnce({ contracts_for: { available: [{ contract_type: 'DIGITMATCH' }] } })
            .mockResolvedValueOnce({ balance: { loginid: 'VRT123', currency: 'USD', balance: 25 } });
        const balance = await preflightNextDigitAccount({
            api, symbol: 'R_100', accountId: 'VRT123', currency: 'USD',
            stake: 1, maxTrades: 5, canSend: always,
        });
        expect(balance).toBe(25);
        expect(request).toHaveBeenCalledTimes(2);
        expect(request.mock.calls[0][0].payload).toEqual({ contracts_for: 'R_100' });
        expect(request.mock.calls[1][0].payload).toEqual({ balance: 1 });
    });

    it('allows one sequential stake when the authenticated broker omits optional balance loginid', async () => {
        request
            .mockResolvedValueOnce({ contracts_for: { available: [{ contract_type: 'DIGITMATCH' }] } })
            .mockResolvedValueOnce({ balance: { currency: 'USD', balance: 0.5 } });
        await expect(preflightNextDigitAccount({
            api, symbol: 'R_100', accountId: 'VRT123',
            currency: 'USD', stake: 0.5, maxTrades: 5, canSend: always,
        })).resolves.toBe(0.5);
    });

    it('rejects unavailable real-money balance and mismatched broker identity', async () => {
        request
            .mockResolvedValueOnce({ contracts_for: { available: [{ contract_type: 'DIGITMATCH' }] } })
            .mockResolvedValueOnce({ balance: { loginid: 'CR_WRONG', currency: 'USD', balance: 500 } });
        await expect(preflightNextDigitAccount({
            api, symbol: 'R_100', accountId: 'CR_CORRECT',
            currency: 'USD', stake: 1, maxTrades: 5, canSend: always,
        })).rejects.toThrow(/account or currency/);
    });

    it('makes one Deriv purchase, reports its lifecycle and uses verified settlement P/L', async () => {
        const onProposal = jest.fn();
        const onBought = jest.fn();
        request
            .mockResolvedValueOnce({ proposal: { id: 'quote-123', ask_price: 1 } })
            .mockResolvedValueOnce({ buy: { contract_id: 871234, buy_price: 1 } })
            .mockResolvedValueOnce({ proposal_open_contract: {
                contract_id: 871234, status: 'won', profit: 0.87,
                entry_spot: 123.45, exit_spot: 123.46,
            } });
        const result = await placeNextDigitMatch({
            api, symbol: 'R_100', accountId: 'VRT123', currency: 'USD',
            digit: 7, stake: 1, canBuy: always, canObserve: always, onProposal, onBought,
        });
        expect(result).toMatchObject({
            contractId: '871234', digit: 7, status: 'won', profit: 0.87,
            entrySpot: 123.45, exitSpot: 123.46,
        });
        expect(onProposal).toHaveBeenCalledWith({ proposalId: 'quote-123', price: 1 });
        expect(onBought).toHaveBeenCalledWith(expect.objectContaining({ contractId: '871234', price: 1 }));
        expect(request.mock.calls.filter(call => call[0].payload.buy)).toHaveLength(1);
        expect(request.mock.calls.filter(call => call[0].payload.proposal_open_contract)).toHaveLength(1);
    });

    it('never sends a purchase when the account goes inactive before proposal', async () => {
        await expect(placeNextDigitMatch({
            api, symbol: 'R_100', accountId: 'CR123', currency: 'USD',
            digit: 7, stake: 0.5, canBuy: () => false, canObserve: always,
        })).rejects.toThrow(/stopped/);
        expect(request).not.toHaveBeenCalled();
    });

    it('halts with a manual-reconciliation block when a purchase reply is lost', async () => {
        request
            .mockResolvedValueOnce({ proposal: { id: 'quote-1', ask_price: 0.5 } })
            .mockRejectedValueOnce(Object.assign(new Error('Socket closed'), {
                bulkRequest: { kind: 'connection_lost', dispatched: true, requestType: 'buy' },
            }));
        const promise = placeNextDigitMatch({
            api, symbol: 'R_100', accountId: 'CR123', currency: 'USD',
            digit: 7, stake: 0.5, canBuy: always, canObserve: always,
        });
        await expect(promise).rejects.toMatchObject({ unconfirmed: true });
        expect(request.mock.calls.filter(call => call[0].payload.buy)).toHaveLength(1);
    });

    it('never invents a settlement or buys without a real contract ID', async () => {
        request
            .mockResolvedValueOnce({ proposal: { id: 'quote-1', ask_price: 1 } })
            .mockResolvedValueOnce({ buy: {} });
        const promise = placeNextDigitMatch({
            api, symbol: 'R_100', accountId: 'VRT123', currency: 'USD',
            digit: 9, stake: 1, canBuy: always, canObserve: always,
        });
        await expect(promise).rejects.toMatchObject({ unconfirmed: true });
        expect(request.mock.calls.filter(call => call[0].payload.buy)).toHaveLength(1);
    });

    it('requires both contract types during Auto preflight', async () => {
        request.mockResolvedValueOnce({ contracts_for: { available: [{ contract_type: 'DIGITMATCH' }] } });
        await expect(preflightNextDigitAccount({
            api, symbol: 'R_100', accountId: 'VRT123', currency: 'USD',
            stake: 1, maxTrades: 5, canSend: always, contractMode: 'auto',
        })).rejects.toThrow(/all selected/);
        expect(request).toHaveBeenCalledTimes(1);
    });

    it('places a genuine DIGITDIFF proposal and settles only its confirmed purchase', async () => {
        request
            .mockResolvedValueOnce({ proposal: { id: 'diff-quote', ask_price: 1, payout: 1.12 } })
            .mockResolvedValueOnce({ buy: { contract_id: 12345, buy_price: 1 } })
            .mockResolvedValueOnce({ proposal_open_contract: { contract_id: 12345, status: 'won', profit: 0.12 } });
        const result=await placeNextDigitMatch({api,symbol:'R_100',accountId:'VRT123',currency:'USD',digit:0,stake:1,canBuy:always,canObserve:always,contractType:'DIGITDIFF'});
        expect(request.mock.calls[0][0].payload).toMatchObject({contract_type:'DIGITDIFF',barrier:'0'});
        expect(result).toMatchObject({contractType:'DIGITDIFF',digit:0,profit:0.12});
        expect(request.mock.calls.filter(call=>call[0].payload.buy)).toHaveLength(1);
    });

    it.each([[5,'DIGITDIFF','diff-quote'],[9,'DIGITMATCH','match-quote']])('Auto compares both quotes and buys only the selected contract (match payout %s)', async (matchPayout,type,quoteId)=>{
        const onSelected=jest.fn();
        request
            .mockResolvedValueOnce({ proposal: { id: 'match-quote', ask_price: 1, payout: matchPayout } })
            .mockResolvedValueOnce({ proposal: { id: 'diff-quote', ask_price: 1, payout: 1.12 } })
            .mockResolvedValueOnce({ buy: { contract_id: 12346, buy_price: 1 } })
            .mockResolvedValueOnce({ proposal_open_contract: { contract_id: 12346, status: 'won', profit: 0.12 } });
        const result=await placeNextDigitMatch({
            api,symbol:'R_100',accountId:'VRT123',currency:'USD',digit:4,stake:1,canBuy:always,canObserve:always,onSelected,
            candidates:[{contractType:'DIGITMATCH',digit:4,p:0.15},{contractType:'DIGITDIFF',digit:0,p:0.95}]
        });
        expect(request.mock.calls.slice(0,2).map(call=>call[0].payload.contract_type)).toEqual(['DIGITMATCH','DIGITDIFF']);
        expect(request.mock.calls.filter(call=>call[0].payload.buy).map(call=>call[0].payload.buy)).toEqual([quoteId]);
        expect(onSelected).toHaveBeenCalledWith(expect.objectContaining({contractType:type}));
        expect(result.contractType).toBe(type);
    });

    it('does not purchase when one Auto quote is invalid', async ()=>{
        request
            .mockResolvedValueOnce({ proposal: { id: 'match-quote', ask_price: 1, payout: 9 } })
            .mockResolvedValueOnce({ proposal: { id: 'diff-quote', ask_price: 1 } });
        await expect(placeNextDigitMatch({
            api,symbol:'R_100',accountId:'VRT123',currency:'USD',digit:4,stake:1,canBuy:always,canObserve:always,
            candidates:[{contractType:'DIGITMATCH',digit:4,p:0.15},{contractType:'DIGITDIFF',digit:0,p:0.95}]
        })).rejects.toThrow(/Both fresh payouts/);
        expect(request.mock.calls.filter(call=>call[0].payload.buy)).toHaveLength(0);
    });
});

describe('Matches & Differs bulk order workers',()=>{
 const input={api,symbol:'R_100',accountId:'CR123',currency:'USD',digit:5,stake:5,contractType:'DIGITDIFF',canBuy:always,canObserve:always};
 it('uses separate quotes and contract IDs for overlapping workers',async()=>{
  let n=0;const calls=[];
  const send=async(_api,payload,guard)=>{
   expect(guard()).toBe(true);calls.push(payload);
   if(payload.proposal)return {proposal:{id:'q'+(++n),ask_price:5,payout:5.4}};
   if(payload.buy)return {buy:{contract_id:Number(payload.buy.slice(1)),buy_price:5}};
   return {proposal_open_contract:{contract_id:payload.contract_id,status:'won',profit:0.4,exit_tick_time:101}};
  };
  const results=await Promise.all([placeNextDigitMatch({...input,request:send}),placeNextDigitMatch({...input,request:send})]);
  expect(new Set(results.map(r=>r.contractId)).size).toBe(2);
  expect(calls.filter(p=>p.buy)).toHaveLength(2);
  expect(results.every(r=>r.exitTickTime===101)).toBe(true);
 });
 it('never sends a buy if evidence cannot be persisted',async()=>{
  const send=jest.fn().mockResolvedValue({proposal:{id:'q',ask_price:5,payout:5.4}});
  await expect(placeNextDigitMatch({...input,request:send,beforeBuy:()=>{throw Error('Storage unavailable')}})).rejects.toThrow('Storage unavailable');
  expect(send).toHaveBeenCalledTimes(1);
 });
 it('discards a quote when the target tick changes before buy',async()=>{
  let fresh=true;
  const send=jest.fn(async()=>{fresh=false;return {proposal:{id:'q',ask_price:5,payout:5.4}}});
  await expect(placeNextDigitMatch({...input,request:send,canBuy:()=>fresh})).rejects.toMatchObject({staleSignal:true});
  expect(send).toHaveBeenCalledTimes(1);
 });
 it('rejects quotes above the reserved stake',async()=>{
  const send=jest.fn().mockResolvedValue({proposal:{id:'q',ask_price:5.01,payout:5.4}});
  await expect(placeNextDigitMatch({...input,request:send})).rejects.toThrow(/appropriately priced/);
  expect(send).toHaveBeenCalledTimes(1);
 });
});

describe('prepared same-tick batch quotes',()=>{
 const input={api,symbol:'R_100',accountId:'CR123',currency:'USD',digit:5,stake:5,contractType:'DIGITDIFF',canBuy:always,canObserve:always};
 it('prepares ten separate quotes and buys each once without another proposal',async()=>{
  let n=0;const calls=[];
  const send=async(_api,payload,guard)=>{
   expect(guard()).toBe(true);calls.push(payload);
   if(payload.proposal)return {proposal:{id:'q'+(++n),ask_price:5,payout:5.4}};
   if(payload.buy)return {buy:{contract_id:Number(payload.buy.slice(1)),buy_price:5}};
   return {proposal_open_contract:{contract_id:payload.contract_id,status:'won',profit:0.4,exit_tick_time:101}};
  };
  const quotes=await prepareNextDigitBatchQuotes({...input,candidate:{contractType:'DIGITDIFF',digit:5},count:10,request:send});
  expect(quotes).toHaveLength(10);expect(calls.every(p=>p.proposal)).toBe(true);
  const results=await Promise.all(quotes.map(preparedQuote=>placeNextDigitMatch({...input,preparedQuote,request:send})));
  expect(new Set(results.map(r=>r.contractId)).size).toBe(10);
  expect(calls.filter(p=>p.proposal)).toHaveLength(10);
  expect(calls.filter(p=>p.buy)).toHaveLength(10);
 });
 it('never uses a repeated proposal ID for multiple workers',async()=>{
  const quotes=await prepareNextDigitBatchQuotes({...input,candidate:{contractType:'DIGITDIFF',digit:5},count:10,request:async()=>({proposal:{id:'same',ask_price:5,payout:5.4}})});
  expect(quotes).toHaveLength(1);
 });
 it('rejects expired and mismatched prepared quotes before sending',async()=>{
  const quote={id:'q',ask:5,payout:5.4,quotedAt:Date.now(),symbol:input.symbol,currency:input.currency,stake:5,contractType:'DIGITDIFF',digit:5};
  const send=jest.fn();
  await expect(placeNextDigitMatch({...input,preparedQuote:{...quote,quotedAt:Date.now()-5000},request:send})).rejects.toMatchObject({staleSignal:true});
  await expect(placeNextDigitMatch({...input,preparedQuote:{...quote,digit:6},request:send})).rejects.toMatchObject({staleSignal:true});
  expect(send).not.toHaveBeenCalled();
 });
});

describe('Recovery contract availability from verified next-digit preflight',()=>{
    beforeEach(()=>jest.clearAllMocks());
    it('exposes the full offered contract list without changing normal preflight requests',async()=>{
        const onContracts=jest.fn();
        request.mockResolvedValueOnce({contracts_for:{available:['DIGITMATCH','DIGITDIFF','DIGITUNDER','DIGITEVEN'].map(contract_type=>({contract_type}))}})
            .mockResolvedValueOnce({balance:{loginid:'VRT123',currency:'USD',balance:10}});
        await expect(preflightNextDigitAccount({api,symbol:'R_100',accountId:'VRT123',currency:'USD',stake:.5,maxTrades:5,contractMode:'matches',canSend:always,onContracts})).resolves.toBe(10);
        expect(onContracts).toHaveBeenCalledWith(['DIGITMATCH','DIGITDIFF','DIGITUNDER','DIGITEVEN']);
        expect(request).toHaveBeenCalledTimes(2);
    });
    it('does not publish availability when the original contract is absent',async()=>{
        const onContracts=jest.fn();
        request.mockResolvedValueOnce({contracts_for:{available:[{contract_type:'DIGITUNDER'}]}});
        await expect(preflightNextDigitAccount({api,symbol:'R_100',accountId:'VRT123',currency:'USD',stake:.5,maxTrades:5,canSend:always,onContracts})).rejects.toThrow('Deriv does not offer');
        expect(onContracts).not.toHaveBeenCalled();
        expect(request).toHaveBeenCalledTimes(1);
    });
});


it('verified master persists the operation before buy, uses the server response and settles through the normal socket',async()=>{
 const beforeBuy=jest.fn();
 const send=jest.fn(async()=>{
  expect(beforeBuy).toHaveBeenCalledWith({price:.5,proposalId:'selected-quote',operationId:'fixture-op'});
  return {buy:{contract_id:98765,buy_price:.5}};
 });
 const prepareServerPurchase=jest.fn(()=>({operationId:'fixture-op',send}));
 request.mockReset()
  .mockResolvedValueOnce({proposal:{id:'selected-quote',ask_price:.5,payout:1.1}})
  .mockResolvedValueOnce({proposal_open_contract:{contract_id:98765,status:'won',profit:.6}});
 const result=await placeNextDigitMatch({api,symbol:'R_100',accountId:'CR123',currency:'USD',digit:4,stake:.5,canBuy:always,canObserve:always,beforeBuy,prepareServerPurchase});
 expect(prepareServerPurchase).toHaveBeenCalledWith(expect.objectContaining({contractType:'DIGITMATCH',barrier:4,ask:.5,payout:1.1}),expect.any(Function));
 expect(send).toHaveBeenCalledTimes(1);
 expect(request.mock.calls.filter(call=>call[0].payload.buy)).toHaveLength(0);
 expect(result).toMatchObject({contractId:'98765',profit:.6,status:'won'});
});

it('verified master ambiguous confirmation never falls back to a browser buy',async()=>{
 const send=jest.fn(async()=>{throw Error('Unknown server response');});
 request.mockReset().mockResolvedValueOnce({proposal:{id:'selected-quote',ask_price:.5,payout:1.1}});
 await expect(placeNextDigitMatch({api,symbol:'R_100',accountId:'CR123',currency:'USD',digit:4,stake:.5,canBuy:always,canObserve:always,
  prepareServerPurchase:()=>({operationId:'fixture-op',send})})).rejects.toMatchObject({unconfirmed:true});
 expect(send).toHaveBeenCalledTimes(1);
 expect(request.mock.calls.filter(call=>call[0].payload.buy)).toHaveLength(0);
});
