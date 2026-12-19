import { recoveryStake, recordRecovery, emptyRecovery } from '../recovery';
import { PaperSession } from '../paper-session';
import type { Forecast, PredictionFrame } from '../prediction-engine';
import type { AnalyzerTick } from '../../../features/digit-analyzer/types/digit-analyzer.types';
const tick=(i:number,digit:number):AnalyzerTick=>({id:'R_100:'+i,epoch:i,digit,quote:'123.4'+digit});
const forecast=(t:AnalyzerTick):Forecast=>({symbol:'R_100',model:'ensemble',sourceId:t.id,sourceEpoch:t.epoch,digits:[0,1,2],scores:Array(10).fill(.1)});
const frame=(t:AnalyzerTick,previous?:Forecast):PredictionFrame=>({upcoming:forecast(t),evaluated:previous?{forecast:previous,outcomeId:t.id,actual:t.digit,hit:previous.digits.includes(t.digit)}:null});
const config={symbol:'R_100',model:'ensemble' as const,stakeCents:100,maxRounds:20};
const setup=(action:'reset'|'pause'|'stop',maxAttempts:number|null=1)=>{
    const p=new PaperSession();p.start({...config,recovery:{action,maxAttempts}});
    const a=tick(100,3),b=tick(102,8),c=tick(104,9);
    p.accept(a,frame(a));p.accept(b,frame(b,forecast(a)));
    return {p,b,c};
};
describe('cumulative paper recovery',()=>{
    it('rounds stake up in cents and uses original cycle profit target',()=>{
        expect(recoveryStake(100,300,undefined)).toBe(150);
        expect(recoveryStake(100,750,undefined)).toBe(225);
        expect(recoveryStake(100,1425,undefined)).toBe(338);
        expect(recoveryStake(100,300,300)).toBe(100);
        expect(recordRecovery(emptyRecovery(),-300,{maxAttempts:1,action:'stop'}).limit).toBe(false);
    });
    it('recovers two misses and returns to base with 6 USD cycle net',()=>{
        const {p,b,c}=setup('stop',null);
        expect(p.snapshot().pendingStakeCents).toBe(150);
        const next=p.accept(c,frame(c,forecast(b)));
        expect(next.recovery.lossCents).toBe(750);expect(next.pendingStakeCents).toBe(225);
        const d=tick(106,1),end=p.accept(d,frame(d,forecast(c)));
        expect(end.profitCents).toBe(600);expect(end.recovery.lossCents).toBe(0);expect(end.recovery.recoveredCycles).toBe(1);expect(end.pendingStakeCents).toBe(100);
    });
    it('accepts a loss and resets without erasing session P/L',()=>{
        const {p,b,c}=setup('reset');
        const s=p.accept(c,frame(c,forecast(b)));
        expect(s.profitCents).toBe(-750);expect(s.recovery.acceptedLossCents).toBe(750);expect(s.pendingStakeCents).toBe(100);
    });
    it('pauses at the limit, requires explicit acceptance on resume, and preserves loss',()=>{
        const {p,b,c}=setup('pause');
        const s=p.accept(c,frame(c,forecast(b)));
        expect(s.paused).toBe(true);expect(s.pending).toBeNull();expect(s.recovery.lossCents).toBe(750);
        expect(p.resume().recovery.acceptedLossCents).toBe(750);expect(p.snapshot().profitCents).toBe(-750);
    });
    it('stops at the limit and never increases stake for a voided round',()=>{
        const {p,c}=setup('stop');
        expect(p.accept(c,frame(c)).recovery.lossCents).toBe(300);
        const d=tick(106,9),s=p.accept(d,frame(d,forecast(c)));
        expect(s.running).toBe(false);expect(s.recovery.lossCents).toBe(750);expect(s.pending).toBeNull();
    });
    it('enforces prospective loss even with unlimited attempts',()=>{
        const p=new PaperSession();p.start({...config,lossCents:500,recovery:{action:'reset',maxAttempts:null}});
        const a=tick(100,3),b=tick(102,8);p.accept(a,frame(a));const s=p.accept(b,frame(b,forecast(a)));
        expect(s.running).toBe(false);expect(s.profitCents).toBe(-300);expect(s.pending).toBeNull();
    });
});

describe('recovery cycles do not depend on session P/L',()=>{
 it('raises stake after a loss following wins and resets after recovery',()=>{
  const p=new PaperSession();p.start({...config,recovery:{action:'stop',maxAttempts:null}});
  const a=tick(100,9),b=tick(102,1),c=tick(104,2),d=tick(106,8),e=tick(108,9),g=tick(110,1);
  p.accept(a,frame(a));p.accept(b,frame(b,forecast(a)));p.accept(c,frame(c,forecast(b)));
  expect(p.snapshot()).toMatchObject({profitCents:1200,nextStakeCents:100});
  expect(p.accept(d,frame(d,forecast(c)))).toMatchObject({profitCents:900,pendingStakeCents:150,recovery:{lossCents:300,attempts:0}});
  expect(p.accept(e,frame(e,forecast(d)))).toMatchObject({profitCents:450,pendingStakeCents:225,recovery:{lossCents:750,attempts:1}});
  expect(p.accept(g,frame(g,forecast(e)))).toMatchObject({profitCents:1800,pendingStakeCents:100,recovery:{lossCents:0,recoveredCycles:1}});
 });
});
