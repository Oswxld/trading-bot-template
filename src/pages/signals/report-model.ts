import type {PaperState} from './signal-paper';
import type {BrokerSnapshot} from './signal-broker-session';
import {SIGNAL_CONTRACTS} from './signal-scoring';
export type ReportRow=Readonly<{id:string;symbol:string;contract:string;entry:string|null;exit:string|null;entryEpoch:number;exitEpoch:number|null;stake:number;payout:number;profit:number;status:'won'|'lost'|'void';timing:string}>;
const label=(key:string)=>SIGNAL_CONTRACTS.find(c=>c.key===key)?.label??key;
export function reportRows(paper:PaperState,broker:BrokerSnapshot|null,actual:boolean):ReportRow[]{
 if(actual)return (broker?.trades??[]).map(t=>({id:t.id,symbol:t.symbol,contract:label(t.key),entry:t.entrySpot??null,exit:t.exitSpot??null,entryEpoch:t.entryEpoch,exitEpoch:t.exitEpoch,stake:t.price,payout:t.price+t.profit,profit:t.profit,status:t.status,timing:t.timingVerified?'Verified':'Not verified'}));
 return paper.trades.map(t=>({id:'Virtual '+t.number,symbol:t.symbol,contract:label(t.contractKey),entry:t.entry.quote,exit:t.exit?.quote??null,entryEpoch:t.entry.epoch,exitEpoch:t.exit?.epoch??null,stake:t.stake,payout:t.payout,profit:t.profit,status:t.status,timing:t.status==='void'?'Voided':'Observed next tick'}));
}
export type RecordedTotals=Readonly<{paper:number;broker:number;paperSessions:number;brokerSessions:number}>;
export const emptyTotals=():RecordedTotals=>({paper:0,broker:0,paperSessions:0,brokerSessions:0});
export function archiveTotals(t:RecordedTotals,p:PaperState,b:BrokerSnapshot|null):RecordedTotals{
 return {paper:t.paper+(p.limits?p.profit:0),broker:t.broker+(b?.risk.startedAt!=null?b.risk.profit:0),paperSessions:t.paperSessions+Number(!!p.limits),brokerSessions:t.brokerSessions+Number(b?.risk.startedAt!=null)};
}
/** CSV text fields are quoted and protected against spreadsheet formula execution. */
const safe=(v:string)=>'"'+(/^[=+@\-\t\r\n]/.test(v)?"'"+v:v).replace(/"/g,'""')+'"';
const amount=(n:number)=>(n/100).toFixed(2);
export function reportCsv(rows:readonly ReportRow[],mode:'paper'|'demo'|'real'){
 return ['Mode,Contract ID,Market,Contract,Entry spot,Exit spot,Signal epoch,Exit epoch,Stake USD,Payout USD,Net PL USD,Status,Timing',...rows.map(r=>[safe(mode),safe(r.id),safe(r.symbol),safe(r.contract),safe(r.entry??''),safe(r.exit??''),r.entryEpoch,r.exitEpoch??'',amount(r.stake),amount(r.payout),amount(r.profit),safe(r.status),safe(r.timing)].join(','))].join('\r\n');
}
