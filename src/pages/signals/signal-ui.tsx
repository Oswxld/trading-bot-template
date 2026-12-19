import React from 'react';
import {countDigitFrequencies} from '../../features/digit-analyzer/services/digit-frequency';
import type {MarketScanRow} from './market-scanner';
export const percent=(v:number|null|undefined)=>v==null?'—':(100*v).toFixed(1)+'%';
export const roi=(v:number|null|undefined)=>v==null?'—':(v>0?'+':'')+(100*v).toFixed(1)+'%';
export const labels={green:'Most frequent',blue:'Second most frequent',amber:'Second least frequent',red:'Least frequent',neutral:'Neutral'};
type Tone=keyof typeof labels;
export function Icon({kind}:{kind:'radar'|'bolt'|'trophy'|'search'}){
 const shapes={radar:<><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="m12 12 7-7"/><circle cx="15" cy="9" r="1" fill="currentColor"/></>,bolt:<path d="m13 2-8 12h7l-1 8 8-12h-7z"/>,trophy:<><path d="M8 3h8v7a4 4 0 0 1-8 0V3Zm0 2H4v2a4 4 0 0 0 4 4m8-6h4v2a4 4 0 0 1-4 4M12 14v5m-4 2h8"/></>,search:<><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></>};
 return <span className={'sh-icon sh-icon-'+kind} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{shapes[kind]}</svg></span>;
}
export function SignalDigits({row,entry,live}:{row:MarketScanRow;entry?:number;live:boolean}){
 const {counts,totalTicks}=countDigitFrequencies(row.ticks);
 const sorted=Array.from({length:10},(_,i)=>i).sort((a,b)=>counts[b]-counts[a]||a-b);
 const current=live?row.ticks[row.ticks.length-1]?.digit:undefined;
 return <div className="sh-digits" aria-label="Live digit distribution">{counts.map((count,d)=>{
  const rank=sorted.indexOf(d),tone:Tone=!totalTicks||counts[sorted[0]]===counts[sorted[9]]?'neutral':rank===0?'green':rank===1?'blue':rank===8?'amber':rank===9?'red':'neutral';
  const share=totalTicks?count/totalTicks:null;
  return <div key={d} className="sh-digit-cell" aria-label={'Digit '+d+', '+percent(share)+(entry===d?', entry':'')+(current===d?', current':'')}>
   <div className="sh-cursor-slot">{current===d&&<span className="sh-cursor" aria-hidden="true"/>}</div>
   <div className="sh-digit" data-tone={tone} data-entry={entry===d} data-current={current===d}>
    <svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="20" className="sh-track"/>{share!==null&&share>0&&<circle cx="24" cy="24" r="20" className="sh-arc" pathLength="100" strokeDasharray={Math.min(100,share*400)+' 100'} transform="rotate(-90 24 24)"/>}</svg>
    <span><strong>{d}</strong><small>{percent(share)}</small></span>
   </div>
  </div>;
 })}</div>;
}
export function Stat({label,value}:{label:string;value:React.ReactNode}){return <div className="sh-stat"><small>{label}</small><strong>{value}</strong></div>;}
