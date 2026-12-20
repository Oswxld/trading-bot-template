import {createSignalLease,signalValidity,effectiveValidity,canResumePaper,PAPER_SIGNAL_SUSPENDED,formatValidity,rescanConfig,validityMinutes} from '../signal-lifecycle';
import {defaultTraderConfig} from '../trader-config';
import type {LoadedSignal} from '../signal-transfer';
import {SignalPaperSession,paperLimits} from '../signal-paper';
const draft={symbol:'R_25',contractKey:'over:4',signal:{candidate:{contract:{family:'over-under'}}}} as LoadedSignal;
describe('Signal validity lease and rescan scope',()=>{
 it('uses the configured monotonic duration, not indicative quote expiry',()=>{
  const lease=createSignalLease(draft,'10',500);
  expect(signalValidity(lease,500)).toMatchObject({state:'active',remainingMs:600000,fraction:1});
  expect(signalValidity(lease,90500).state).toBe('active');
  expect(signalValidity(lease,590500).state).toBe('expiring');
  expect(signalValidity(lease,600500)).toEqual({state:'expired',remainingMs:0,fraction:0});
  expect(signalValidity(lease,499).state).toBe('expired');
  expect(formatValidity(599001)).toBe('10:00');expect(formatValidity(1001)).toBe('00:02');
 });
 it('rejects invalid duration settings and never revives an expired lease',()=>{
  for(const v of ['','0','-1','1.5','Infinity','1441','1e2'])expect(()=>validityMinutes(v)).toThrow();
  expect(signalValidity(null,100).state).toBe('none');
  const lease=createSignalLease(draft,'1',0);expect(signalValidity(lease,60000).state).toBe('expired');
 });
 it('retains user preferences and risk settings, optionally pinning the prior contract only',()=>{
  const c={...defaultTraderConfig(),marketMode:'auto' as const,stake:'0.50',takeWins:'7'};
  expect(rescanConfig(c,draft)).toMatchObject({marketMode:'auto',contractKey:'over:4',stake:'0.50',takeWins:'7'});
  expect(rescanConfig({...c,restrictContract:false},draft).contractKey).toBe('');
  expect(rescanConfig({...c,contractKey:'under:5'},draft).contractKey).toBe('under:5');
 });
});

it('uses earlier quote expiry without extending the lease',()=>{
 const d={...draft,loadedAt:100000,signal:{...draft.signal,quoteExpiresAt:190000}} as LoadedSignal;
 const l=createSignalLease(d,'10',1000);
 expect(effectiveValidity(l,1000,100000).remainingMs).toBe(90000);
 expect(effectiveValidity(l,91000,190000).state).toBe('expired');
 expect(effectiveValidity(l,1000,99999).state).toBe('expired');
});
it('only permits automatic continuation after explicitly armed paper expiry',()=>{
 const base={...new SignalPaperSession().snapshot(),limits:paperLimits(defaultTraderConfig()),reason:PAPER_SIGNAL_SUSPENDED};
 expect(canResumePaper(true,true,true,base)).toBe(true);
 expect(canResumePaper(false,true,true,base)).toBe(false);
 expect(canResumePaper(true,false,true,base)).toBe(false);
 expect(canResumePaper(true,true,false,base)).toBe(false);
 expect(canResumePaper(true,true,true,{...base,reason:'Stopped by user'})).toBe(false);
 expect(canResumePaper(true,true,true,{...base,terminalReason:'Take profit reached'})).toBe(false);
 expect(canResumePaper(true,true,true,{...base,recovery:{...base.recovery,paused:true}})).toBe(false);
});
