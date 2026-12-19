import {api_base} from '@/external/bot-skeleton/services/api/api-base';
import {getAdminAuthUser} from '@/services/admin-supabase-auth';
import {isAdminTestSessionReady,TEST_DEMO_ID,TEST_REAL_ID} from '@/services/admin-test-kit';
import {paperAccount,paperQuote,paperRecoveryQuote} from '../services/paper-analysis-order';
import {EXPLORER_FAMILIES} from '../services/contract-intelligence';
jest.mock('@/external/bot-skeleton/services/api/api-base',()=>({api_base:{}}));
jest.mock('@/services/admin-supabase-auth',()=>({getAdminAuthUser:jest.fn()}));
jest.mock('@/services/admin-test-kit',()=>({isAdminTestSessionReady:jest.fn(),getAdminTestBalances:jest.fn(()=>({TEST_DEMO:100,TEST_REAL:100})),TEST_DEMO_ID:'TEST_DEMO',TEST_REAL_ID:'TEST_REAL'}));
const catalog=Object.values(EXPLORER_FAMILIES).flat();
const contract=key=>catalog.find(c=>c.key===key);
const send=jest.fn();
beforeEach(()=>{
 jest.clearAllMocks();
 getAdminAuthUser.mockReturnValue({id:'test-owner'});
 isAdminTestSessionReady.mockReturnValue(true);
 api_base.account_id=TEST_DEMO_ID;
 api_base.api={isAdminSimulation:true,simulatedAccountId:TEST_DEMO_ID,send};
 send.mockResolvedValue({proposal:{id:'local-quote',ask_price:.5,payout:1}});
});
test.each([['under:7','DIGITUNDER','7'],['over:2','DIGITOVER','2'],['match:1','DIGITMATCH','1'],['differ:8','DIGITDIFF','8'],['even','DIGITEVEN',null],['odd','DIGITODD',null]])('isolated recovery quote %s has exact contract payload',async(key,type,barrier)=>{
 const a=paperAccount();
 await expect(paperRecoveryQuote(a,'R_100',.5,contract(key),()=>true)).resolves.toMatchObject({key,currency:'USD',symbol:'R_100',stake:.5});
 expect(send).toHaveBeenCalledTimes(1);
 const payload=send.mock.calls[0][0];
 expect(payload).toMatchObject({proposal:1,contract_type:type,amount:.5,duration:1});
 if(barrier===null)expect(payload).not.toHaveProperty('barrier');else expect(payload.barrier).toBe(barrier);
});
test('cannot dispatch recovery quote to genuine transport or changed simulated account',async()=>{
 const a=paperAccount();
 api_base.api={isAdminSimulation:false,send};
 await expect(paperRecoveryQuote(a,'R_100',.5,contract('even'),()=>true)).rejects.toThrow('No genuine order sent');
 api_base.account_id=TEST_REAL_ID;
 await expect(paperRecoveryQuote(a,'R_100',.5,contract('under:7'),()=>true)).rejects.toThrow('No genuine order sent');
 expect(send).not.toHaveBeenCalled();
});
test('rejects invalid barriers, unauthenticated owner and disabled dispatch',async()=>{
 const a=paperAccount();
 await expect(paperRecoveryQuote(a,'R_100',.5,{...contract('under:7'),barrier:0},()=>true)).rejects.toThrow('Invalid paper quote');
 await expect(paperRecoveryQuote(a,'R_100',.5,contract('even'),()=>false)).rejects.toThrow('No genuine order sent');
 getAdminAuthUser.mockReturnValue(null);
 await expect(paperRecoveryQuote(a,'R_100',.5,contract('even'),()=>true)).rejects.toThrow('No genuine order sent');
 expect(send).not.toHaveBeenCalled();
});
test('ordinary paper quote still uses its original allowed contract catalog',async()=>{
 await expect(paperQuote(paperAccount(),'R_100',.5,contract('even'),()=>true)).rejects.toThrow('Invalid paper quote');
 expect(send).not.toHaveBeenCalled();
});
