import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPaperExecutionSession,openPaperContract,applyPaperTick,stopPaperExecution} from './paper-execution.mjs';
const settings={mode:'fixed',fixedStake:'0.50',multiplier:null,maxStake:'1.00',maxConcurrent:2,stopLoss:'1.00',takeProfit:'0.80'};
const identity={sessionId:'22222222-2222-4333-8444-555555555555',accountId:'DOT200',accountType:'demo',currency:'USD',recordId:'11111111-2222-4333-8444-555555555555',revision:1,settings,balanceMinor:1000,paperActivated:true};
const session=changes=>createPaperExecutionSession({...identity,...changes});
const intent=(n='a',terms={})=>({state:'paper_recorded',paperOnly:true,executionAuthorized:false,riskReserved:false,intentId:n.repeat(64),accountId:identity.accountId,accountType:'demo',currency:'USD',recordId:identity.recordId,settingsRevision:1,stake:'0.50',terms:{contractType:'DIGITOVER',market:'R_100',basis:'stake',duration:2,durationUnit:'t',barrier:'4',...terms}});
const open=(s,i=intent(),changes={})=>openPaperContract(s,{intent:i,quote:{simulated:true,intentId:i.intentId,currency:'USD',stakeMinor:50,payoutMinor:90,openingSequence:10,...changes}});
const tick=(s,sequence,digit)=>applyPaperTick(s,{market:'R_100',sequence,digit});
test('requires explicit paper activation and rejects real accounts',()=>{
 for(const change of [{paperActivated:false},{accountType:'real'},{accountId:'DOT200_ADMIN_TEST'}])assert.throws(()=>session(change),{message:'PAPER_SESSION_INVALID'});
});
test('reserves simulated stake and settles using the duration tick, not randomness',()=>{
 const initial=session(),opened=open(initial);
 assert.equal(opened.event.kind,'paper_opened');assert.equal(opened.event.reservedMinor,50);
 assert.equal(initial.contracts.length,0);
 assert.equal(open(opened.state).event.reason,'DUPLICATE_INTENT');
 const first=tick(opened.state,11,1);assert.equal(first.event.settlements.length,0);
 assert.equal(tick(first.state,11,9).state.contracts[0].ticks,1);
 const done=tick(first.state,12,7);
 assert.equal(done.event.settlements[0].profitMinor,40);
 assert.equal(done.state.balanceMinor,1040);assert.equal(done.state.realizedMinor,40);
 assert.equal(done.state.executionAuthorized,false);assert.equal(done.event.simulated,true);
 assert.equal(tick(done.state,13,8).event.settlements.length,0);
});
test('validates all six digit conditions and exact loss amounts',()=>{
 for(const [contractType,barrier,digit,win] of [['DIGITEVEN',null,2,true],['DIGITODD',null,2,false],['DIGITMATCH','4',4,true],['DIGITDIFF','4',4,false],['DIGITOVER','4',4,false],['DIGITUNDER','4',3,true]]){
  const s=open(session(),intent('a',{contractType,barrier,duration:1})).state;
  const done=tick(s,11,digit);assert.equal(done.event.settlements[0].win,win);
  assert.equal(done.state.realizedMinor,win?40:-50);
 }
});
test('enforces aggregate exposure, concurrency, simulated balance and targets',()=>{
 const initial=session(),one=open(initial).state,two=open(one,intent('b')).state;
 assert.equal(open(two,intent('c')).event.reason,'CONCURRENCY_LIMIT');
 const narrow=session({settings:{...settings,maxConcurrent:5,stopLoss:'0.75',maxStake:'0.75'}});
 assert.equal(open(open(narrow).state,intent('b')).event.reason,'STOP_LOSS_EXPOSURE');
 const low=session({balanceMinor:40});assert.equal(open(low).event.reason,'INSUFFICIENT_PAPER_BALANCE');
 const won=tick(tick(two,11,8).state,12,9).state;
 assert.equal(open(won,intent('c')).event.reason,'TAKE_PROFIT');
 const lost=tick(tick(two,11,8).state,12,0).state;
 assert.equal(open(lost,intent('c')).event.reason,'STOP_LOSS_EXPOSURE');
});
test('unknown tick gaps hold exposure and stop new opens; stop still allows settlement',()=>{
 const opened=open(session()).state,gap=tick(opened,12,9);
 assert.equal(gap.state.contracts[0].status,'unknown');
 assert.equal(gap.event.unknown.length,1);
 assert.equal(open(gap.state,intent('b')).event.reason,'PAPER_RECONCILIATION_REQUIRED');
 const stopped=stopPaperExecution(opened).state;
 assert.equal(open(stopped,intent('b')).event.reason,'PAPER_SESSION_INACTIVE');
 assert.equal(tick(tick(stopped,11,9).state,12,9).event.settlements.length,1);
});
test('rejects wrong revision, account, malformed terms and unverified hypothetical quote',()=>{
 for(const i of [{...intent(),settingsRevision:2},{...intent(),accountId:'DOT999'},{...intent(),executionAuthorized:true},intent('a',{barrier:'9'})]){
  assert.equal(open(session(),i).event.reason,'PAPER_INTENT_INVALID');
 }
 assert.equal(open(session(),intent(),{simulated:false}).event.reason,'PAPER_QUOTE_INVALID');
 assert.equal(open(session(),intent(),{payoutMinor:0}).event.reason,'PAPER_QUOTE_INVALID');
});
