import {quote,quoteRecovery,execute} from '../services/over-under-order';
import {overUnderRequest} from '../services/over-under-rate-limit';
import {EXPLORER_FAMILIES} from '../services/contract-intelligence';
jest.mock('../services/over-under-rate-limit',()=>({overUnderRequest:jest.fn()}));
const request=jest.mocked(overUnderRequest);
const args={api:{},symbol:'R_100',currency:'USD',stake:.5,canSend:()=>true};
const contract=key=>Object.values(EXPLORER_FAMILIES).flat().find(c=>c.key===key);
beforeEach(()=>{jest.clearAllMocks();request.mockResolvedValue({proposal:{id:'quote-1',ask_price:.5,payout:.95}});});
test.each([['under:7','DIGITUNDER','7'],['over:2','DIGITOVER','2'],['match:1','DIGITMATCH','1'],['differ:8','DIGITDIFF','8']])('recovery quote %s uses exact catalogued contract and barrier',async(key,type,barrier)=>{
 await expect(quoteRecovery({...args,contract:contract(key)})).resolves.toMatchObject({key,symbol:'R_100',currency:'USD',stake:.5});
 expect(request.mock.calls[0][1]).toMatchObject({contract_type:type,barrier,duration:1,duration_unit:'t',basis:'stake',amount:.5});
});
test.each([['even','DIGITEVEN'],['odd','DIGITODD']])('parity quote %s has no barrier',async(key,type)=>{
 await quoteRecovery({...args,contract:contract(key)});
 expect(request.mock.calls[0][1].contract_type).toBe(type);
 expect(request.mock.calls[0][1]).not.toHaveProperty('barrier');
});
test('normal Over/Under adapter still rejects cross-family contracts',async()=>{
 await expect(quote({...args,contract:contract('match:1')})).rejects.toThrow('Quote cancelled');
 expect(request).not.toHaveBeenCalled();
});
test('recovery rejects forged catalog keys, invalid barriers and cancellation',async()=>{
 await expect(quoteRecovery({...args,contract:{...contract('under:7'),barrier:0}})).rejects.toThrow('Quote cancelled');
 await expect(quoteRecovery({...args,contract:{...contract('even'),barrier:2}})).rejects.toThrow('Quote cancelled');
 await expect(quoteRecovery({...args,contract:contract('match:1'),canSend:()=>false})).rejects.toThrow('Quote cancelled');
 expect(request).not.toHaveBeenCalled();
});
test('rejects payout with ask exceeding authorized stake',async()=>{
 request.mockResolvedValueOnce({proposal:{id:'bad',ask_price:1,payout:2}});
 await expect(quoteRecovery({...args,contract:contract('even')})).rejects.toThrow('No valid stake-bounded payout quote');
});


test('verified master Over/Under persists operation and does not replay unknown confirmation on the direct socket',async()=>{
 const beforeBuy=jest.fn(),direct=jest.fn(),q={id:'selected-quote',key:'under:7',symbol:'R_100',currency:'USD',stake:.5,ask:.5,payout:.95,at:Date.now()};
 const send=jest.fn(async()=>{
  expect(beforeBuy).toHaveBeenCalledWith({...q,operationId:'fixture-op'});
  throw Error('Unknown server response');
 });
 await expect(execute({api:{connection:{readyState:1}},q,canBuy:()=>true,canObserve:()=>true,beforeBuy,onBought:jest.fn(),request:direct,
  prepareServerPurchase:()=>({operationId:'fixture-op',send})})).rejects.toMatchObject({unconfirmed:true});
 expect(send).toHaveBeenCalledTimes(1);expect(direct).not.toHaveBeenCalled();
});
