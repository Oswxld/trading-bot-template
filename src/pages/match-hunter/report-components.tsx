import {useState} from 'react';
import type {PaperRound} from './paper-session';
import type {BrokerRound} from './broker-contracts';
import type {FinancialTotals} from './report-finance';
const usd=(c:number)=>String.fromCharCode(36)+(c/100).toFixed(2);
const signed=(c:number)=>(c<0?'−':c>0?'+':'')+usd(Math.abs(c));
const tone=(c:number|null)=>c===null||c===0?'neutral':c>0?'positive':'negative';
export function FinancialHeadlines({session,overall}:{session:number|null;overall:FinancialTotals|null}){
 return <div className='mh-financial-headlines' aria-label='Session and overall financial results'>
 <article className='mh-financial-headline'><span>Session P/L</span><strong data-tone={tone(session)}>{session===null?'—':signed(session)}</strong><small>Current / latest run</small><svg viewBox='0 0 24 24' aria-hidden='true' fill='none' stroke='currentColor' strokeWidth='1.7'><rect x='3' y='5' width='18' height='14' rx='3'/><path d='M21 10h-6a2 2 0 0 0 0 4h6'/></svg></article>
 <article className='mh-financial-headline'><span>Overall Net P/L</span><strong data-tone={tone(overall?.netCents??null)}>{overall?signed(overall.netCents):'—'}</strong><small>Recorded runs · this browser tab</small><svg viewBox='0 0 24 24' aria-hidden='true' fill='none' stroke='currentColor' strokeWidth='1.7'><path d='M3 19h18M5 15l5-5 4 3 5-8M15 5h4v4'/></svg></article>
 </div>;
}
export function GrossResults({totals}:{totals:FinancialTotals}){
 return <div className='mh-gross-results'><div><span>Gross profit</span><strong data-tone='positive'>{signed(totals.grossProfitCents)}</strong></div><div><span>Gross loss</span><strong data-tone='negative'>{signed(-totals.grossLossCents)}</strong></div></div>;
}
export type ReportLeg=Readonly<{digit:number;status:string;stakeCents:number|null;profitCents:number|null;contractId?:string}>;
export type ReportRound=Readonly<{number:number;digits:readonly number[];status:string;profitCents:number;recoveryAttempt:number;settledAt:number;balanceAfterCents:number;legs:readonly ReportLeg[];actual?:number;complete:boolean}>;
export const paperReportRows=(rounds:readonly PaperRound[]):ReportRound[]=>rounds.map(r=>({number:r.number,digits:r.forecast.digits,status:r.hit?'Match':'Miss',profitCents:r.profitCents,recoveryAttempt:r.recoveryAttempt,settledAt:r.settledAt,balanceAfterCents:r.balanceAfterCents,actual:r.actual,complete:true,legs:r.legs.map(l=>({digit:l.digit,status:l.hit?'Won':'Lost',stakeCents:l.stakeCents,profitCents:l.profitCents}))}));
export const brokerReportRows=(rounds:readonly BrokerRound[]):ReportRound[]=>rounds.map(r=>({number:r.number,digits:r.digits,status:r.status,profitCents:r.profitCents,recoveryAttempt:r.recoveryAttempt,settledAt:r.settledAt,balanceAfterCents:r.balanceAfterCents,complete:r.complete,legs:r.results.map(l=>l.state==='settled'?{digit:l.digit,status:l.leg.status,stakeCents:l.leg.priceCents,profitCents:l.leg.profitCents,contractId:l.leg.contractId}:{digit:l.digit,status:l.state,stakeCents:null,profitCents:null})}));
const csvCell=(v:string|number|null|undefined)=>'"'+String(v??'').replace(/"/g,'""')+'"';
export function downloadTransactions(rows:readonly ReportRound[],mode:string){
 const csv=[['mode','round','recovery_attempt','settled_at','round_status','digit','contract_status','stake_USD','profit_USD','contract_id'],...rows.flatMap(r=>r.legs.map(l=>[mode,r.number,r.recoveryAttempt,new Date(r.settledAt).toISOString(),r.status,l.digit,l.status,l.stakeCents===null?'':(l.stakeCents/100).toFixed(2),l.profitCents===null?'':(l.profitCents/100).toFixed(2),l.contractId??'']))].map(row=>row.map(csvCell).join(',')).join('\r\n');
 const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='match-hunter-'+mode+'-transactions.csv';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function Transactions({rows,mode}:{rows:readonly ReportRound[];mode:'paper'|'real'|'demo'|'simulated'}){
 const [expanded,setExpanded]=useState(true),[overrides,setOverrides]=useState<Record<number,boolean>>({});
 return <><div className='mh-transactions-toolbar'><button type='button' disabled={!rows.length} onClick={()=>{setExpanded(true);setOverrides({});}}>Expand</button><button type='button' disabled={!rows.length} onClick={()=>{setExpanded(false);setOverrides({});}}>Hide</button><button type='button' disabled={!rows.length} onClick={()=>downloadTransactions(rows,mode)}>↓ Download</button></div>
 <div className='mh-paper-history mh-transaction-list'>{rows.length?[...rows].reverse().map(r=>{
 const open=overrides[r.number]??expanded;
 return <article key={r.number} className='mh-paper-row mh-transaction' data-tone={r.complete?tone(r.profitCents):'neutral'}>
 <div className='mh-transaction-heading'><div><strong>#{r.number} · {r.digits.join(' / ')}{r.actual===undefined?'':' → '+r.actual}</strong><small>{new Date(r.settledAt).toLocaleTimeString()} · {r.recoveryAttempt?'Recovery '+r.recoveryAttempt:'Base round'} · {r.status}</small></div><strong data-tone={tone(r.profitCents)}>{signed(r.profitCents)}</strong></div>
 {!r.complete&&<small className='mh-incomplete-label'>Incomplete or unsynchronized · confirmed amounts only</small>}
 <button className='mh-view-detail' type='button' aria-expanded={open} onClick={()=>setOverrides(s=>({...s,[r.number]:!open}))}>{open?'Hide detail':'View detail'}</button>
 {open&&<><small>Balance after settlement: {usd(r.balanceAfterCents)}{!r.complete?' (confirmed only)':''}</small><div className='mh-paper-legs'>{r.legs.map(l=><small key={l.digit} className='mh-transaction-leg' data-tone={tone(l.profitCents)}><span>Digit {l.digit} · {l.status}{l.contractId?' · #'+l.contractId:''}</span><span>{l.stakeCents===null?'—':usd(l.stakeCents)}</span><strong>{l.profitCents===null?'—':signed(l.profitCents)}</strong></small>)}</div></>}
 </article>;}) : <p>No {mode==='paper'?'simulated':'broker'} rounds yet.</p>}</div></>;
}
export function ReportFooter({drawdown,nextStake,balance}:{drawdown:number;nextStake:number|null;balance:number|null}){
 return <div className='mh-report-footer' aria-label='Trading financial statistics'><div><span>Current drawdown</span><strong>{usd(drawdown)}</strong></div><div><span>Next stake / digit</span><strong>{nextStake===null?'—':usd(nextStake)}</strong></div><div><span>Session balance</span><strong>{balance===null?'—':usd(balance)}</strong></div></div>;
}
