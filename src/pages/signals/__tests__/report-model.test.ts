import {reportRows,reportCsv,archiveTotals,emptyTotals} from '../report-model';
import {SignalPaperSession} from '../signal-paper';
import type {PaperState} from '../signal-paper';
import type {BrokerSnapshot} from '../signal-broker-session';
const paper=new SignalPaperSession(()=>1000).snapshot();
const tick={id:'R_100:1000:1',epoch:1000,quote:'1000.09',digit:9};
const sample={...paper,trades:[{number:1,symbol:'R_100',contractKey:'even',entry:tick,exit:null,stake:100,payout:100,profit:0,status:'void'}]} as PaperState;
describe('Signal reports',()=>{
 it('keeps virtual and actual results separate and never fabricates missing spots',()=>{
  expect(reportRows(sample,null,false)).toMatchObject([{id:'Virtual 1',entry:'1000.09',exit:null,status:'void',profit:0}]);
  expect(reportRows(sample,null,true)).toEqual([]);
  const b:BrokerSnapshot={accountId:'VRTC1',kind:'demo',running:false,busy:false,reason:'Stopped',risk:paper,unconfirmed:false,trades:[{id:'123',symbol:'R_100',key:'even',price:100,profit:-100,status:'lost',entryEpoch:1000,exitEpoch:1002,timingVerified:false}]};
  expect(reportRows(sample,b,true)).toMatchObject([{id:'123',entry:null,exit:null,payout:0,profit:-100,timing:'Not verified'}]);
 });
 it('exports cents as dollar amounts and protects text fields',()=>{
  const row={...reportRows(sample,null,false)[0],symbol:'=SUM(1,2)',profit:-95};
  const csv=reportCsv([row],'paper');expect(csv).toContain('"\'=SUM(1,2)"');expect(csv).toContain(',-0.95,');expect(csv).toContain('"paper"');
 });
 it('accumulates only explicitly reset sessions, separately by mode',()=>{
  const p={...paper,limits:{} as PaperState['limits'],profit:95};
  expect(archiveTotals(emptyTotals(),p,null)).toEqual({paper:95,broker:0,paperSessions:1,brokerSessions:0});
  expect(archiveTotals(emptyTotals(),paper,null)).toEqual(emptyTotals());
 });
});
