import { prospectiveRisk,terminalRisk,trailingThreshold } from '../paper-risk';
import { PaperSession } from '../paper-session';
import type { Forecast,PredictionFrame } from '../prediction-engine';
import type { AnalyzerTick } from '../../../features/digit-analyzer/types/digit-analyzer.types';
const base={wins:0,losses:1,profitCents:-300,balanceCents:99700,peakCents:100000,nextStakeCents:150,recovery:{lossCents:300},startedAt:1000};
describe('prospective paper risk',()=>{
 it('uses full loss, cycle exposure and drawdown from peak',()=>{
  expect(prospectiveRisk({maxRounds:10,lossCents:749},base,1000)).toContain('stop loss');
  expect(prospectiveRisk({maxRounds:10,cycleExposureCents:749},base,1000)).toContain('cycle exposure');
  expect(prospectiveRisk({maxRounds:10,drawdownLimitCents:749},base,1000)).toContain('drawdown');
  expect(prospectiveRisk({maxRounds:10,lossCents:750,cycleExposureCents:750,drawdownLimitCents:750},base,1000)).toBeNull();
 });
 it('enforces the wall-clock deadline',()=>{
  expect(terminalRisk({maxRounds:10,maxDurationSeconds:2},base,3000)).toContain('time limit');
 });
});
const tick=(i:number,digit:number):AnalyzerTick=>({id:'R_100:'+i,epoch:i,digit,quote:'123.4'+digit});
const forecast=(t:AnalyzerTick):Forecast=>({symbol:'R_100',model:'ensemble',sourceId:t.id,sourceEpoch:t.epoch,digits:[0,1,2],scores:Array(10).fill(.1)});
const frame=(t:AnalyzerTick,previous?:Forecast):PredictionFrame=>({upcoming:forecast(t),evaluated:previous?{forecast:previous,outcomeId:t.id,actual:t.digit,hit:previous.digits.includes(t.digit)}:null});
const config={symbol:'R_100',model:'ensemble' as const,stakeCents:100,maxRounds:2};
describe('paper risk integration',()=>{
 it('terminal round limit takes precedence over a recovery pause',()=>{
  const p=new PaperSession();p.start({...config,recovery:{maxAttempts:1,action:'pause'}});
  const a=tick(100,3),b=tick(102,8),c=tick(104,9);
  p.accept(a,frame(a));p.accept(b,frame(b,forecast(a)));const end=p.accept(c,frame(c,forecast(b)));
  expect(end.running).toBe(false);expect(end.paused).toBe(false);expect(end.reason).toBe('Maximum rounds reached');expect(end.totalStakeCents).toBe(750);
  expect(end.longestLossStreak).toBe(2);expect(end.largestStakeCents).toBe(150);expect(end.rounds[1].balanceAfterCents).toBe(99250);
 });
 it('settles an armed round after time expiry but does not rearm',()=>{
  let now=1000;const p=new PaperSession(()=>now);p.start({...config,maxDurationSeconds:1});
  const a=tick(100,3),b=tick(102,1);p.accept(a,frame(a));now=2000;
  expect(p.checkTime().running).toBe(true);
  const end=p.accept(b,frame(b,forecast(a)));expect(end.reason).toBe('Session time limit reached');expect(end.pending).toBeNull();expect(end.totalPayoutCents).toBe(900);expect(end.profitCents).toBe(600);
 });
 it('expires without a pending round',()=>{
  let now=1000;const p=new PaperSession(()=>now);p.start({...config,maxDurationSeconds:1});now=2000;expect(p.checkTime().running).toBe(false);
 });
});

describe('trailing profit stop parity with Custom Trader',()=>{
 const trail={maxRounds:20,trailingActivationCents:1000,trailingDropCents:300};
 const state=(peak:number,profit:number)=>({...base,peakCents:100000+peak,balanceCents:100000+profit,profitCents:profit});
 it('waits for activation, ratchets up, and stops at or below threshold',()=>{
  expect(trailingThreshold(trail,state(999,999))).toBeNull();
  expect(trailingThreshold(trail,state(1000,1000))).toBe(700);
  expect(trailingThreshold(trail,state(1800,1600))).toBe(1500);
  expect(terminalRisk(trail,state(1800,1501),1000)).toBeNull();
  expect(terminalRisk(trail,state(1800,1500),1000)).toBe('Trailing profit stop reached');
  expect(trailingThreshold({maxRounds:20},state(1800,1500))).toBeNull();
 });
 it('settles a full loss, stops at the trailing floor, and blocks recovery rearming',()=>{
  const p=new PaperSession();p.start({...config,...trail,recovery:{maxAttempts:null,action:'reset'}});
  const a=tick(100,3),b=tick(102,1),c=tick(104,2),d=tick(106,9);
  p.accept(a,frame(a));p.accept(b,frame(b,forecast(a)));
  const peak=p.accept(c,frame(c,forecast(b)));expect(peak.profitCents).toBe(1200);expect(trailingThreshold(trail,peak)).toBe(900);
  const end=p.accept(d,frame(d,forecast(c)));expect(end.profitCents).toBe(900);expect(end.running).toBe(false);expect(end.reason).toBe('Trailing profit stop reached');expect(end.pending).toBeNull();
 });
 it('rejects partial or nonpositive configuration',()=>{
  const p=new PaperSession();expect(()=>p.start({...config,trailingActivationCents:1000})).toThrow();expect(()=>p.start({...config,trailingActivationCents:1000,trailingDropCents:0})).toThrow();
 });
});

describe('exclusive take profit goals',()=>{
 it('rejects ambiguous goals and invalid winning-round targets',()=>{
  for(const limits of [{takeCents:100,takeWins:1},{takeWins:0},{takeWins:1.5},{takeWins:3},{takeWins:NaN}])
   expect(()=>new PaperSession().start({...config,...limits})).toThrow();
 });
 it('counts cumulative wins across misses with recovery and stops without rearming',()=>{
  const p=new PaperSession();p.start({...config,maxRounds:20,takeWins:2,recovery:{maxAttempts:null,action:'stop'}});
  const a=tick(100,9),b=tick(102,8),c=tick(104,1),d=tick(106,9),e=tick(108,2),f=tick(110,1);
  p.accept(a,frame(a));p.accept(b,frame(b,forecast(a)));
  const first=p.accept(c,frame(c,forecast(b)));expect(first).toMatchObject({wins:1,losses:1,profitCents:600,running:true});
  p.accept(d,frame(d,forecast(c)));
  const end=p.accept(e,frame(e,forecast(d)));expect(end).toMatchObject({wins:2,losses:2,profitCents:1200,running:false,pending:null,reason:'Winning rounds target reached'});
  expect(p.accept(f,frame(f,forecast(e))).wins).toBe(2);
 });
 it('does not count voids, preserves manual targets and allows risk stops to preempt wins',()=>{
  const p=new PaperSession();p.start({...config,maxRounds:10,takeWins:2,lossCents:300});
  const a=tick(100,9),b=tick(102,1),c=tick(104,9);
  p.accept(a,frame(a));expect(p.accept(b,frame(b)).wins).toBe(0);
  expect(p.accept(c,frame(c,forecast(b)))).toMatchObject({wins:0,losses:1,running:false,reason:'Stop loss reached'});
  const manual=new PaperSession();manual.start({...config,maxRounds:10,takeCents:600});
  manual.accept(a,frame(a));expect(manual.accept(b,frame(b,forecast(a)))).toMatchObject({wins:1,running:false,reason:'Take profit reached'});
 });
});
