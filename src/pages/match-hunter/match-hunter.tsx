import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMarketCatalog } from '../../features/digit-analyzer/hooks/use-market-catalog';
import { useLiveTicks } from '../../features/digit-analyzer/hooks/use-live-ticks';
import { buildDigitSnapshot, type DigitSnapshot } from './market-observation';
import { MIN_PREDICTION_TICKS, type PredictionModel } from './prediction-engine';
import { PredictionPerformance, MODELS, MODEL_NAMES, type PerformanceFrame, type ModelMetrics } from './prediction-performance';
import type { RollingTickSnapshot } from '../../features/digit-analyzer/services/rolling-tick-window';
import type { HistoryLoadPhase } from '../../features/digit-analyzer/services/synchronized-tick-window';
import type { AnalyzerSampleSize, AnalyzerTick } from '../../features/digit-analyzer/types/digit-analyzer.types';
import { PaperSession, PAPER_PAYOUT_MULTIPLIER, PAPER_START_BALANCE, type PaperConfig, type PaperState } from './paper-session';
import { prospectiveRisk, trailingThreshold } from './paper-risk';
import { roundPreview } from './round-preview';
import { DEFAULT_STRESS_ROUNDS, RECOMMENDATION_BUDGET_PERCENT, projectPaperLosses, recommendPaperStake, recommendAccountStake, ACCOUNT_PLANNING_MIN_STAKE_CENTS } from './paper-stake-plan';
import { useApiBase } from '@/hooks/useApiBase';
import { DerivWSAccountsService } from '@/services/derivws-accounts.service';
import { OAuthTokenExchangeService } from '@/services/oauth-token-exchange.service';
import { matchAccount, createBrokerTransport } from './broker-transport';
import { BrokerSession, type BrokerState, type BrokerTransport } from './broker-session';
import {FinancialHeadlines,GrossResults,Transactions,ReportFooter,paperReportRows,brokerReportRows} from './report-components';
import {paperTotals,brokerTotals,readOverall,saveRunTotals,type FinancialTotals,type LedgerScope} from './report-finance';
import {DiagnosticsPanel} from './diagnostics-panel';
import {LocalDemoSession,type LocalDemoReport} from './local-demo-session';
import {LocalDemoPanel} from './local-demo-panel';
import {PairedDemoPanel} from './paired-demo-panel';
import {diagnosticClock,DIAGNOSTIC_STAKE_CENTS,DIAGNOSTIC_ROUNDS,DIAGNOSTIC_LOSS_CENTS,DIAGNOSTIC_SECONDS} from './execution-diagnostics';
import './match-hunter.scss';
const usd=(cents:number)=>String.fromCharCode(36)+(cents/100).toFixed(2);
const signed=(cents:number)=>(cents<0?'−':'+')+usd(Math.abs(cents));
const cents=(value:string)=>{const n=Number(value);if(!value.trim()||!Number.isFinite(n)||n<=0||Math.abs(n*100-Math.round(n*100))>1e-7)throw new Error('Enter positive USD amounts with at most two decimals');return Math.round(n*100);};
const optionalCents=(value:string)=>value.trim()?cents(value):undefined;

const DIGITS = Array.from({ length: 10 }, (_, digit) => digit);
const DEFAULTS = { stake: '1', paperBalance: String(PAPER_START_BALANCE), stressRounds: String(DEFAULT_STRESS_ROUNDS), rounds: '50', recovery: true, attempts: '5', unlimited: true,
    target: '', targetMode: 'base' as 'base'|'custom', recoveryLoss: '', action: 'stop', takeEnabled: false, takeMode: 'manual' as 'manual'|'wins', take: '', takeWins: '10', loss: '', maxStake: '', exposure: '', balance: '', drawdown: '', cycleExposure: '', duration: '', trailing: false, activation: '10', drop: '3', sample: '1000', model: 'ensemble', confidence: '' };
type Config = typeof DEFAULTS;
type ReportTab = 'Summary' | 'Transactions' | 'Journal';
const REPORT_TABS: ReportTab[] = ['Summary', 'Transactions', 'Journal'];


export function DigitCircles({ snapshot }: { snapshot: DigitSnapshot | null }) {
    const ranking = snapshot ? DIGITS.slice().sort((a,b) => snapshot.frequencies[b]-snapshot.frequencies[a] || a-b) : [];
    const evaluated = snapshot?.predicted ?? [];
    const actual = snapshot?.actual ?? null;
    return <div className='mh-digit-grid' aria-label='Last evaluated prediction and actual digit'>
        {DIGITS.map(digit => {
            const rank = ranking.indexOf(digit);
            const color = rank === 0 ? 'var(--mh-green)' : rank === 1 ? 'var(--mh-blue)' : rank === 8 ? 'var(--mh-amber)' : rank === 9 ? 'var(--mh-red)' : 'var(--mh-ring)';
            const frequency = snapshot?.frequencies[digit];
            const selected = evaluated.includes(digit);
            const latest = actual === digit;
            const result = latest && evaluated.length === 3 ? (selected ? ' hit' : ' miss') : '';
            return <div key={digit} className='mh-digit-cell' aria-label={`Digit ${digit}, ${frequency == null ? 'no data' : frequency.toFixed(1)+' percent'}${selected?', predicted':''}${latest?', actual':''}`}>
                <span className='mh-pointer-slot'>{latest && <span className='mh-pointer' aria-hidden='true' />}</span>
                <div className={'mh-digit'+(selected?' predicted':'')+result}>
                    <svg viewBox='0 0 48 48' aria-hidden='true'>
                        <circle cx='24' cy='24' r='20' stroke='var(--mh-ring)' strokeWidth='3' fill='none'/>
                        {frequency != null && frequency > 0 && <circle cx='24' cy='24' r='20' stroke={color} strokeWidth='3' fill='none' pathLength='100' strokeLinecap='round' strokeDasharray={`${Math.min(100,Math.max(0,frequency*4))} 100`} transform='rotate(-90 24 24)'/>}
                    </svg>
                    <div className='mh-digit-value'><strong>{digit}</strong><small>{frequency == null ? '—' : frequency.toFixed(1)+'%'}</small></div>
                </div>
            </div>;
        })}
    </div>;
}

const settingIcons={
    setup:<><circle cx='12' cy='12' r='8.5'/><circle cx='12' cy='12' r='4.5'/><circle cx='12' cy='12' r='1' fill='currentColor'/><path d='m16 8 5-5m-4 0h4v4'/></>,
    recovery:<><path d='M20 10a8 8 0 0 0-14-5L3 8m0-5v5h5M4 14a8 8 0 0 0 14 5l3-3m0 5v-5h-5'/><path d='M12 9v6m-3-3h6'/></>,
    risk:<><path d='m12 3 8 3v6c0 4.5-3 7.5-8 9-5-1.5-8-4.5-8-9V6l8-3Z'/><path d='m8 12 3 3 5-6'/></>,
    prediction:<><path d='M12 5a3 3 0 0 0-5.8-1A3.5 3.5 0 0 0 3.5 10a3.5 3.5 0 0 0 1.4 6.6A3.7 3.7 0 0 0 12 19m0-14a3 3 0 0 1 5.8-1 3.5 3.5 0 0 1 2.7 6 3.5 3.5 0 0 1-1.4 6.6A3.7 3.7 0 0 1 12 19V5M7 9c2 0 3 1.5 3 3m4-2c2 0 3 1 3 3'/></>,
    paper:<><path d='M9 3h6m-5 0v7l-5 8a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-8V3M8 15h8'/><circle cx='11' cy='17.5' r='.7' fill='currentColor'/><circle cx='14' cy='19' r='.5' fill='currentColor'/></>,
    trophy:<><path d='M8 3h8v7a4 4 0 0 1-8 0V3Zm0 2H4v2a4 4 0 0 0 4 4m8-6h4v2a4 4 0 0 1-4 4M12 14v4m-4 3h8m-6-3h4'/><path d='m12 5 .8 1.7 1.9.3-1.4 1.3.4 1.9L12 9.3l-1.7.9.4-1.9L9.3 7l1.9-.3Z'/></>,
    coins:<><circle cx='12' cy='12' r='9'/><path d='M15 8h-4a2 2 0 0 0 0 4h2a2 2 0 0 1 0 4H9m3-10v12'/></>,
    account:<><rect x='3' y='5' width='18' height='14' rx='4'/><path d='M3 9h18m-5 5h5m-5 2h5'/></>,
} satisfies Record<string,React.ReactNode>;
function SettingsIcon({kind}:{kind:keyof typeof settingIcons}){
    return <span className={'mh-setting-icon mh-icon-'+kind} aria-hidden='true'><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round'>{settingIcons[kind]}</svg></span>;
}
function SettingsHeader({kind,title,description}:{kind:keyof typeof settingIcons;title:string;description:string}){
    return <summary className='mh-setting-header'><SettingsIcon kind={kind}/><span className='mh-setting-caption'><strong>{title}</strong><small>{description}</small></span><span className='mh-setting-chevron' aria-hidden='true'><svg viewBox='0 0 16 16' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round'><path d='m4 6 4 4 4-4'/></svg></span></summary>;
}
function RecoverySwitch({label,description,checked,disabled,onChange}:{label:string;description:string;checked:boolean;disabled:boolean;onChange:(value:boolean)=>void}){
    return <div className='mh-switch-row'><div><strong>{label}</strong><small>{description}</small></div><button type='button' role='switch' className='mh-recovery-switch' aria-label={label} aria-checked={checked} disabled={disabled} onClick={()=>onChange(!checked)}><span className='mh-switch-thumb' aria-hidden='true'/><span className='mh-switch-word' aria-hidden='true'>{checked?'ON':'OFF'}</span></button></div>;
}

function TakeProfitProgress({config,wins,profit}:{config:PaperConfig|null|undefined;wins:number;profit:number}){
    const byWins=config?.takeWins!==undefined;
    const target=byWins?config?.takeWins:config?.takeCents;
    if(target===undefined||target<=0)return null;
    const current=byWins?wins:profit;
    const remaining=Math.max(0,target-current),percent=Math.max(0,Math.min(100,Math.floor(current/target*100)));
    return <section className='mh-take-progress' aria-label='Take profit progress' data-reached={current>=target}>
        <div className='mh-take-heading'><SettingsIcon kind={byWins?'trophy':'coins'}/><div><strong>{byWins?'Winning rounds target':'Profit target'}</strong><small>{current>=target?'Goal reached':byWins?'Cumulative settled wins':'Session net profit'}</small></div><b>{percent}%</b></div>
        <strong className='mh-take-score'>{byWins?current+' / '+target:signed(current)+' / '+usd(target)}</strong>
        <progress aria-label='Take profit target progress' max={target} value={Math.min(target,Math.max(0,current))}/>
        <small>{byWins?remaining+' wins remaining':usd(remaining)+' remaining'}</small>
    </section>;
}

function Metric({ label, value = '—' }: { label: string; value?: React.ReactNode }) {
    return <div className='mh-metric'><span>{label}</span><strong>{value}</strong></div>;
}

function AccuracyChart({metrics}:{metrics:ModelMetrics|undefined}) {
    if(!metrics?.points.length)return <div className='mh-chart-empty'>Awaiting evaluated live predictions</div>;
    const points=metrics.points;
    const x=(i:number)=>12+(i/Math.max(1,points.length-1))*276;
    const y=(value:number)=>8+(100-value)*.86;
    return <div className='mh-accuracy-chart'><div className='mh-chart-legend'><span>Observed cumulative accuracy</span><span>– – 30% baseline</span></div><svg viewBox='0 0 300 110' role='img' aria-label={'Cumulative prediction accuracy '+metrics.accuracy?.toFixed(1)+' percent across '+metrics.total+' evaluated ticks'}><line x1='12' x2='288' y1={y(30)} y2={y(30)} stroke='var(--mh-muted)' strokeDasharray='4 4'/><polyline points={points.map((p,i)=>x(i)+','+y(p.accuracy)).join(' ')} fill='none' stroke='var(--mh-violet)' strokeWidth='2.5' strokeLinejoin='round'/><circle cx={x(points.length-1)} cy={y(points[points.length-1].accuracy)} r='3' fill='var(--mh-violet)'/><text x='12' y='106' fill='currentColor' fontSize='9'>#{points[0].count}</text><text x='288' y='106' textAnchor='end' fill='currentColor' fontSize='9'>#{metrics.total}</text></svg></div>;
}

function RunStatusBar({state,error}:{state:{running:boolean;paused:boolean;reason:string}|null;error?:string}){
    const draining=!!state?.running&&state.reason.includes('waiting for confirmations');
    const phase=error?'error':!state?'idle':draining?'stopping':state.paused?'paused':state.running?'running':'stopped';
    const title={error:'Unable to start / execution notice',idle:'Not started',stopping:'Stopping bot',paused:'Bot paused',running:'Bot running',stopped:'Bot stopped'}[phase];
    return <div className='mh-run-status' data-phase={phase} role='status' aria-live='polite' aria-atomic='true' aria-label='Bot execution status'>
        <span className='mh-run-status-indicator' aria-hidden='true'/>
        <div><strong>{title}</strong><span>{error||state?.reason||'Press Run to begin a session.'}</span></div>
    </div>;
}

function ReportPanel({ tab, setTab, close, paper, overall, error }: { tab: ReportTab; setTab: (t:ReportTab)=>void; close:()=>void; paper:PaperState; overall:FinancialTotals|null; error?:string }) {
    const total=paper.wins+paper.losses;
    const exposure=paper.pending?paper.pendingStakeCents*3:0;
    const currentDrawdown=paper.peakCents-paper.balanceCents;
    const trail=paper.config?trailingThreshold(paper.config,paper):null;
    const nextBlock=paper.config&&paper.running?prospectiveRisk(paper.config,paper,Date.now()):null;
    return <section className='mh-card mh-reports' aria-label='Match Hunter reports'>
        <button type='button' className='mh-back' onClick={close}>← Back to Match Hunter</button>
        <div className='mh-report-tabs' role='group' aria-label='Report views'>{REPORT_TABS.map(t=><button key={t} type='button' aria-pressed={t===tab} onClick={()=>setTab(t)}>{t}</button>)}</div>
        {tab==='Summary'&&<RunStatusBar state={paper.config?paper:null} error={error}/>}
        <p className='mh-paper-label'>PAPER SIMULATION · virtual USD · assumed 9× payout</p>
        <FinancialHeadlines session={paper.config?paper.profitCents:null} overall={overall}/><GrossResults totals={paperTotals(paper.rounds)}/>{!overall&&<p role='alert'>Local report history unavailable.</p>}
        {tab==='Summary'&&<TakeProfitProgress config={paper.config} wins={paper.wins} profit={paper.profitCents}/>}
        {tab==='Summary' ? <div className='mh-metrics'><Metric label='Starting virtual balance' value={paper.config?usd(paper.config.startingBalanceCents??PAPER_START_BALANCE*100):'—'}/><Metric label='Rounds completed' value={total}/><Metric label='Simulated contracts' value={total*3}/><Metric label='Successful rounds' value={paper.wins}/><Metric label='Unsuccessful rounds' value={paper.losses}/><Metric label='Simulated round win rate' value={total?(paper.wins/total*100).toFixed(1)+'%':'—'}/><Metric label='Voided rounds' value={paper.voided}/><Metric label='Pending virtual exposure' value={usd(exposure)}/><Metric label='Maximum drawdown' value={usd(paper.drawdownCents)}/><Metric label='Current drawdown' value={usd(currentDrawdown)}/><Metric label='Peak session profit' value={signed(paper.profitCents+currentDrawdown)}/><Metric label='Trailing profit stop' value={paper.config?.trailingActivationCents===undefined?'Off':trail===null?'Awaiting activation':signed(trail)}/><Metric label='Total settled stake' value={usd(paper.totalStakeCents)}/><Metric label='Total realized payout' value={usd(paper.totalPayoutCents)}/><Metric label='Return on settled stake' value={paper.totalStakeCents?(paper.profitCents/paper.totalStakeCents*100).toFixed(2)+'%':'—'}/><Metric label='Largest stake / digit' value={usd(paper.largestStakeCents)}/><Metric label='Longest simulated miss streak' value={paper.longestLossStreak}/><Metric label='Next round risk' value={nextBlock??(paper.running?'Within configured limits':'Not running')}/><Metric label='Remaining rounds' value={paper.config?paper.config.maxRounds-total:'—'}/><Metric label='Recovery attempts used' value={paper.config?.recovery?paper.recovery.attempts:'Off'}/><Metric label='Unrecovered cycle loss' value={usd(paper.recovery.lossCents)}/><Metric label='Accepted cycle losses' value={usd(paper.recovery.acceptedLossCents)}/><Metric label='Recovered cycles' value={paper.recovery.recoveredCycles}/></div> : tab==='Transactions'?<Transactions rows={paperReportRows(paper.rounds)} mode='paper'/>:<div className='mh-paper-history'>{paper.journal.length?[...paper.journal].reverse().map((event,i)=><p key={i}>{event}</p>):<p>No simulation events yet.</p>}</div>}
        <div className='mh-desktop-report-footer'><ReportFooter drawdown={currentDrawdown} nextStake={paper.running?paper.nextStakeCents:null} balance={paper.balanceCents}/></div>
    </section>;
}

function BrokerReports({tab,setTab,close,broker,account,overall,error}:{tab:ReportTab;setTab:(t:ReportTab)=>void;close:()=>void;broker:BrokerState|null;account:string;overall:FinancialTotals|null;error?:string}){
 const total=broker?broker.wins+broker.losses:0;
 const trail=broker?trailingThreshold(broker.config,broker):null;
 return <section className='mh-card mh-reports' aria-label='Match Hunter reports'>
 <button type='button' className='mh-back' onClick={close}>← Back to Match Hunter</button>
 <div className='mh-report-tabs' role='group' aria-label='Report views'>{REPORT_TABS.map(t=><button key={t} type='button' aria-pressed={tab===t} onClick={()=>setTab(t)}>{t}</button>)}</div>
 {tab==='Summary'&&<RunStatusBar state={broker} error={error}/>}
 <p className='mh-paper-label'>{broker?broker.kind.toUpperCase()+' DERIV ACCOUNT · '+broker.accountId:'DERIV ACCOUNT · '+(account||'Not connected')}</p>
 <FinancialHeadlines session={broker?.balanceReady?broker.profitCents:null} overall={overall}/><GrossResults totals={brokerTotals(broker?.rounds??[])}/>{!overall&&<p role='status'>Local report history unavailable or account not verified.</p>}
 {broker&&broker.unconfirmedCount>0&&<p role='alert'>Some purchases are unconfirmed. Financial totals are incomplete. Check your account statement.</p>}
 {tab==='Summary'&&<TakeProfitProgress config={broker?.config} wins={broker?.wins??0} profit={broker?.profitCents??0}/>}
 {tab==='Summary'?<div className='mh-metrics'>
 <Metric label='Synchronized rounds' value={total}/><Metric label='Settled contracts' value={broker?.confirmedCount??0}/><Metric label='Successful rounds' value={broker?.wins??0}/><Metric label='Missed rounds' value={broker?.losses??0}/><Metric label='Round win rate' value={total&&broker?(broker.wins/total*100).toFixed(1)+'%':'—'}/><Metric label='Unsynchronized / incomplete rounds' value={broker?broker.rounds.length-total:0}/><Metric label='Unconfirmed contracts' value={broker?.unconfirmedCount??0}/><Metric label='Pending exposure' value={usd(broker?.exposureCents??0)}/><Metric label='Settled stake' value={usd(broker?.totalStakeCents??0)}/><Metric label='Realized payout' value={usd(broker?.totalPayoutCents??0)}/><Metric label='Maximum drawdown' value={usd(broker?.maxDrawdownCents??0)}/><Metric label='Trailing profit stop' value={!broker?.config.trailingActivationCents?'Off':trail===null?'Awaiting activation':signed(trail)}/><Metric label='Unrecovered loss' value={usd(broker?.recovery.lossCents??0)}/><Metric label='Recovery attempts' value={broker?.recovery.attempts??0}/><Metric label='Recovered cycles' value={broker?.recovery.recoveredCycles??0}/><Metric label='Accepted cycle losses' value={usd(broker?.recovery.acceptedLossCents??0)}/><Metric label='API cooldown' value={broker?Math.ceil(broker.cooldownMs/1000)+'s':'—'}/></div>:
 tab==='Transactions'?<Transactions rows={brokerReportRows(broker?.rounds??[])} mode={broker?.kind??'demo'}/>:<div className='mh-paper-history'>{broker?.journal.length?[...broker.journal].reverse().map((event,i)=><p key={i}>{event}</p>):<p>No account execution events.</p>}</div>}
 <div className='mh-desktop-report-footer'><ReportFooter drawdown={broker?broker.peakCents-broker.balanceCents:0} nextStake={broker?.running?broker.nextStakeCents:null} balance={broker?.balanceReady?broker.balanceCents:null}/></div>
 </section>;
}

export default function MatchHunter() {
    const [config,setConfig] = useState<Config>({...DEFAULTS});
    const [tab,setTab] = useState<ReportTab>('Summary');
    const [reports,setReports] = useState(false);
    const workspaceRef=useRef<HTMLElement|null>(null);
    const scrollRef=useRef<HTMLDivElement|null>(null);
    const tradingScroll=useRef(0);
    const wasReports=useRef(false);
    const openReports=()=>{tradingScroll.current=scrollRef.current?.scrollTop??0;setReports(true);};
    const closeReports=()=>setReports(false);
    useEffect(()=>{
        const node=workspaceRef.current;if(!node)return;
        const mq=window.matchMedia('(max-width:800px)'),viewport=window.visualViewport;
        const measure=()=>{
            if(!mq.matches){node.style.removeProperty('--mh-visible-height');return;}
            const bottom=viewport?viewport.offsetTop+viewport.height:window.innerHeight;
            const top=Math.max(node.getBoundingClientRect().top,viewport?.offsetTop??0);
            const height=Math.floor(bottom-top);
            if(height>0)node.style.setProperty('--mh-visible-height',height+'px');
        };
        measure();
        window.addEventListener('resize',measure);
        viewport?.addEventListener('resize',measure);
        viewport?.addEventListener('scroll',measure);
        mq.addEventListener('change',measure);
        const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(measure):null;
        if(node.parentElement)observer?.observe(node.parentElement);
        return()=>{window.removeEventListener('resize',measure);viewport?.removeEventListener('resize',measure);viewport?.removeEventListener('scroll',measure);mq.removeEventListener('change',measure);observer?.disconnect();node.style.removeProperty('--mh-visible-height');};
    },[]);
    useEffect(()=>{
        const scroller=scrollRef.current;
        if(window.matchMedia('(max-width:800px)').matches&&scroller){
            if(reports)scroller.scrollTop=0;
            else if(wasReports.current)scroller.scrollTop=tradingScroll.current;
        }
        wasReports.current=reports;
    },[reports]);
    const paperRef=useRef<PaperSession|null>(null);
    if(!paperRef.current)paperRef.current=new PaperSession();
    const simulator=paperRef.current;
    const [paper,setPaper]=useState(()=>simulator.snapshot());
    const paperRunId=useRef<string|null>(null);
    const paperSavedCount=useRef(0);
    const [ledgerRevision,setLedgerRevision]=useState(0);
    const [ledgerErrors,setLedgerErrors]=useState<ReadonlySet<LedgerScope>>(()=>new Set());
    const [paperError,setPaperError]=useState('');
    const {activeLoginid,isAuthorized}=useApiBase();
    const [execution,setExecution]=useState<'account'|'paper'|null>(null);
    const [broker,setBroker]=useState<BrokerState|null>(null);
    const brokerRef=useRef<BrokerSession|null>(null);
    const localRef=useRef<LocalDemoSession|null>(null);
    const [localReport,setLocalReport]=useState<LocalDemoReport|null>(null);
    const localRunning=!!localReport?.running;
    const [,refreshAccounts]=useState(0);
    const [reconciling,setReconciling]=useState(false);
    const brokerMode=execution==='account'||(execution===null&&isAuthorized);
    const account=matchAccount(activeLoginid,isAuthorized);
    const locked=paper.running||paper.paused||!!broker?.running||localRunning||reconciling;
    const accountKey=brokerMode&&account.ready&&account.kind?account.kind+':'+account.id:'';
    const [idleBalance,setIdleBalance]=useState<{owner:string;cents:number}|null>(null);
    const [balanceError,setBalanceError]=useState('');
    const [balanceRefresh,refreshBalance]=useState(0);
    const appliedStake=useRef('');
    const balanceOwner=useRef('');
    const verifiedBalance=idleBalance?.owner===accountKey?idleBalance.cents:null;
    useEffect(()=>{
        if(balanceOwner.current!==accountKey){
            balanceOwner.current=accountKey;appliedStake.current='';
            setIdleBalance(null);setBalanceError('');
            if(accountKey&&!locked)setConfig(previous=>({...previous,stake:''}));
        }
        if(!accountKey||!account.kind||locked)return;
        let cancelled=false;setIdleBalance(null);setBalanceError('');
        const transport=createBrokerTransport(account.id,account.kind) as unknown as {readBalance:()=>Promise<number>};
        void transport.readBalance().then(value=>{if(!cancelled)setIdleBalance({owner:accountKey,cents:value});}).catch(e=>{if(!cancelled)setBalanceError(e instanceof Error?e.message:'Account balance unavailable');});
        return()=>{cancelled=true;};
    },[accountKey,account.id,account.kind,locked,balanceRefresh]);
    const activeState=brokerMode?broker:paper;
    const reportBroker=broker&&(broker.accountId===account.id||broker.running)?broker:null;
    const ledgerScope:LedgerScope|null=brokerMode?(reportBroker?`${reportBroker.kind}:${reportBroker.accountId}`:account.kind&&account.id?`${account.kind}:${account.id}` as LedgerScope:null):'paper';
    const overall=useMemo(()=>{try{return ledgerScope&&!ledgerErrors.has(ledgerScope)?readOverall(sessionStorage,ledgerScope):null;}catch{return null;}},[ledgerScope,ledgerRevision,ledgerErrors]);
    const reportState=brokerMode?reportBroker:paper;
    const persistReport=useCallback((scope:LedgerScope,id:string,totals:FinancialTotals)=>{let ok=false;try{ok=saveRunTotals(sessionStorage,scope,id,totals)!==null;}catch{/* storage access denied */}if(!ok)setLedgerErrors(previous=>new Set([...previous,scope]));setLedgerRevision(n=>n+1);},[]);
    useEffect(()=>{if(!isAuthorized||!activeLoginid||account.ready||account.kind)return;const token=OAuthTokenExchangeService.getAccessToken();if(!token)return;let cancelled=false;void DerivWSAccountsService.fetchAccountsList(token).then(()=>{if(!cancelled)refreshAccounts(n=>n+1);}).catch(()=>{});return()=>{cancelled=true;};},[activeLoginid,isAuthorized,account.ready,account.kind]);
    const catalog = useMarketCatalog();
    const enabled = catalog.phase === 'ready' && catalog.connectionState === 'live';
    const sampleSize: AnalyzerSampleSize = config.sample === '500' ? 500 : 1000;
    const client = catalog.clientRef.current;
    const [analysisGeneration,setAnalysisGeneration] = useState(0);
    const engine = useMemo(() => new PredictionPerformance(catalog.selectedSymbol), [client, catalog.selectedSymbol, sampleSize, enabled, analysisGeneration]);
    const [prediction,setPrediction] = useState<{owner:PredictionPerformance;frame:PerformanceFrame}|null>(null);
    const observe = useCallback((tick:AnalyzerTick,window:RollingTickSnapshot,history:HistoryLoadPhase)=>{
        if(window.symbol!==catalog.selectedSymbol)return;
        const receivedAt=diagnosticClock();
        const frame=engine.accept(tick,window.ticks,history==='ready'&&window.windowSize===sampleSize);
        const predictionMs=diagnosticClock()-receivedAt;
        setPrediction({owner:engine,frame});
        const live=brokerRef.current;if(live?.snapshot().running)live.onTick(tick,frame.models[live.snapshot().config.model],{receivedAt,predictionMs});
        const local=localRef.current;const localSnapshot=local?.snapshot();if(local&&localSnapshot?.running)local.onTick(tick,frame.models[localSnapshot.model]);
        const active=simulator.snapshot();
        if(active.running&&active.config){
            const next=simulator.accept(tick,frame.models[active.config.model]);
            if(paperRunId.current&&next.rounds.length>paperSavedCount.current){paperSavedCount.current=next.rounds.length;persistReport('paper',paperRunId.current,paperTotals(next.rounds));}
            setPaper(next);
        }
    },[engine,catalog.selectedSymbol,sampleSize,simulator,persistReport]);
    const feed = useLiveTicks(client, catalog.selectedSymbol, enabled, sampleSize, observe);
    const observed = useMemo(() => buildDigitSnapshot(feed.rollingTicks), [feed.rollingTicks]);
    const [stale,setStale] = useState(false);
    useEffect(() => {
        setStale(false);
        if (feed.status !== 'streaming' || !feed.latestTick) return;
        const timer = setTimeout(() => setStale(true), 12000);
        return () => clearTimeout(timer);
    }, [feed.status, feed.latestTick?.id, catalog.selectedSymbol]);
    const fault = catalog.error || feed.error;
    const performance = prediction?.owner===engine ? prediction.frame : null;
    const selectedModel = config.model as PredictionModel;
    const selectedFrame = performance?.models[selectedModel];
    const metrics = performance?.metrics[selectedModel];
    const predictionActive = enabled && !fault && !stale && feed.historyPhase==='ready' && !!performance;
    const upcoming = predictionActive && selectedFrame?.upcoming?.sourceId===feed.latestTick?.id ? selectedFrame?.upcoming??null : null;
    const evaluated = predictionActive && selectedFrame?.evaluated?.outcomeId===feed.latestTick?.id ? selectedFrame?.evaluated??null : null;
    const snapshot = observed ? {...observed,predicted:evaluated?.forecast.digits??[]} : null;
    const status = fault ? 'Connection error' : catalog.phase === 'empty' ? 'No available markets' : !enabled ? 'Connecting' : stale ? 'Waiting for fresh tick' : feed.status === 'streaming' ? 'Live ticks' : 'Loading ticks';
    const marketStatus = fault || catalog.phase === 'empty' || stale || feed.historyPhase === 'error';
    useEffect(()=>{if(!enabled||fault||stale||feed.historyPhase==='error'){if(simulator.snapshot().running||simulator.snapshot().paused)setPaper(simulator.stop('Market feed interrupted'));brokerRef.current?.stop('Market feed interrupted');localRef.current?.stop('Market feed interrupted');}},[enabled,fault,stale,feed.historyPhase,simulator]);
    useEffect(()=>()=>{simulator.stop('Workspace closed');brokerRef.current?.stop('Workspace closed');localRef.current?.stop('Workspace closed');},[simulator]);
    useEffect(()=>{if(!locked)return;const timer=setInterval(()=>setPaper(simulator.checkTime()),500);return()=>clearInterval(timer);},[locked,simulator]);
    const reset = () => { if(locked||brokerRef.current?.snapshot().running||localRef.current?.snapshot().running)return; setLocalReport(null);localRef.current=null;setPaper(simulator.reset());setBroker(null);setPaperError('');appliedStake.current='';refreshBalance(n=>n+1);setConfig({...DEFAULTS,stake:brokerMode?'':DEFAULTS.stake}); setTab('Summary'); setAnalysisGeneration(n=>n+1); catalog.selectMarket('R_100'); };

    const update = <K extends keyof Config>(key:K,value:Config[K])=>{if(!locked&&!brokerRef.current?.snapshot().running&&!simulator.snapshot().running&&!simulator.snapshot().paused){if(key==='stake'&&accountKey)appliedStake.current=accountKey;setConfig(previous=>({...previous,[key]:value}));}};
    const market = (label:string)=><label className='mh-field'><span>{label}</span><select value={catalog.selectedSymbol} disabled={!enabled||locked} onChange={e=>{if(!locked&&!brokerRef.current?.snapshot().running&&!simulator.snapshot().running&&!simulator.snapshot().paused)catalog.selectMarket(e.target.value);}}>{!catalog.markets.some(m=>m.symbol===catalog.selectedSymbol)&&<option value=''>Select market</option>}{catalog.markets.map(m=><option key={m.symbol} value={m.symbol} disabled={m.isOpen===false}>{m.displayName}{m.isOpen===false?' (unavailable)':''}</option>)}</select></label>;
    const number = (key: 'stake'|'paperBalance'|'stressRounds'|'rounds'|'attempts'|'target'|'recoveryLoss'|'take'|'takeWins'|'loss'|'maxStake'|'exposure'|'balance'|'drawdown'|'cycleExposure'|'duration'|'activation'|'drop'|'confidence',label:string, disabled=false,step='0.01')=><label className='mh-field'><span>{label}</span><input type='number' min={step==='1'?1:0} step={step} max={key==='confidence'?100:key==='takeWins'?2000:undefined} value={config[key]} disabled={disabled||locked} onChange={e=>update(key,e.target.value)} placeholder='Not set'/></label>;
    const runningPreview=Boolean(activeState&&(activeState.running||activeState.paused));
    const sessionConfig=runningPreview?activeState?.config:null;
    const previewStake=runningPreview&&activeState?activeState.nextStakeCents:Math.round(Number(config.stake)*100);
    const previewBlocked=localRunning&&localReport?.normalRun?localReport.nextStakeCents===null:Boolean(activeState&&runningPreview&&sessionConfig&&(!brokerMode||broker?.balanceReady)&&prospectiveRisk(sessionConfig,activeState,Date.now()));
    const recoveryEnabled=runningPreview?!!sessionConfig?.recovery:config.recovery;
    const preview=roundPreview({stakeCents:previewStake,cycle:activeState?.recovery??null,recoveryEnabled,active:runningPreview,paused:!!activeState?.paused,blocked:previewBlocked,symbol:catalog.selectedSymbol,now:Date.now(),paperMultiplier:brokerMode?undefined:PAPER_PAYOUT_MULTIPLIER,quote:brokerMode&&broker&&broker.accountId===account.id&&broker.config.symbol===catalog.selectedSymbol?broker.quoteBasis:null});
    const previewMoney=(v:number|null,net=false)=>v===null?'—':net?signed(v):usd(v);
    const recoveryLabel=preview.state==='off'?'Recovery off':preview.state==='paused'?'Recovery paused':preview.state==='blocked'?'Risk limit blocks next round':preview.state==='active'?'Recovery active · Attempt '+preview.attempt:'Recovery ready · Base stake';
    const buildSettings=(baseStake:number):PaperConfig=>({symbol:catalog.selectedSymbol,model:selectedModel,stakeCents:baseStake,startingBalanceCents:brokerMode?undefined:cents(config.paperBalance),maxRounds:Number(config.rounds),takeCents:config.takeEnabled&&config.takeMode==='manual'?cents(config.take):undefined,takeWins:config.takeEnabled&&config.takeMode==='wins'?Number(config.takeWins):undefined,lossCents:optionalCents(config.loss),maxStakeCents:optionalCents(config.maxStake),exposureCents:optionalCents(config.exposure),minBalanceCents:optionalCents(config.balance),drawdownLimitCents:optionalCents(config.drawdown),cycleExposureCents:optionalCents(config.cycleExposure),maxDurationSeconds:config.duration.trim()?Number(config.duration):undefined,trailingActivationCents:config.trailing?cents(config.activation):undefined,trailingDropCents:config.trailing?cents(config.drop):undefined,recovery:config.recovery?{targetCents:config.targetMode==='custom'?cents(config.target):undefined,maxAttempts:config.unlimited?null:Number(config.attempts),action:config.action as 'reset'|'pause'|'stop',lossLimitCents:optionalCents(config.recoveryLoss)}:undefined});
    const paperPlan=useMemo(()=>{
        if(brokerMode)return null;
        try{
            const settings=buildSettings(1);
            const target=Number(config.stressRounds);
            const recommendation=recommendPaperStake(settings,target);
            let selected:ReturnType<typeof projectPaperLosses>|null=null, selectedTarget:ReturnType<typeof projectPaperLosses>|null=null,selectedError='';
            try{const current={...settings,stakeCents:cents(config.stake)};selected=projectPaperLosses(current);selectedTarget=projectPaperLosses(current,target,true);}catch(e){selectedError=e instanceof Error?e.message:'Invalid base stake';}
            return {recommendation,selected,selectedTarget,selectedError,error:''};
        }catch(e){return {recommendation:null,selected:null,selectedTarget:null,selectedError:'',error:e instanceof Error?e.message:'Invalid paper settings'};}
    },[config,brokerMode,catalog.selectedSymbol,selectedModel]);
    const accountPlan=useMemo(()=>{
        if(!accountKey||verifiedBalance===null||verifiedBalance<=0)return null;
        try{
            const settings={...buildSettings(1),startingBalanceCents:verifiedBalance};
            const recommendation=recommendAccountStake(settings,Number(config.stressRounds));
            return {recommendation,error:''};
        }catch(e){return {recommendation:null,error:e instanceof Error?e.message:'Invalid planning settings'};}
    },[accountKey,verifiedBalance,config,catalog.selectedSymbol,selectedModel]);
    // Apply the modeled starting stake until the user manually edits it.
    // Actual recovery sizing continues to use acknowledged broker payouts.
    useEffect(()=>{
        if(!accountKey||locked||verifiedBalance===null||appliedStake.current===accountKey)return;
        const stake=accountPlan?.recommendation?.stakeCents;
        const next=stake!=null&&stake>0?(stake/100).toFixed(2):'';
        setConfig(previous=>previous.stake===next?previous:{...previous,stake:next});
    },[accountKey,locked,verifiedBalance,accountPlan]);
    const run=(diagnostic=false)=>{try{
        if(!predictionActive||!upcoming||locked||simulator.snapshot().running||brokerRef.current?.snapshot().running||localRef.current?.snapshot().running)return;
        setPaperError('');
        if(diagnostic&&(!brokerMode||account.kind!=='demo'||!account.ready||verifiedBalance===null||verifiedBalance<DIAGNOSTIC_STAKE_CENTS*3))throw Error('Latency test requires a connected funded virtual Demo account');
        const settings:PaperConfig=diagnostic?{symbol:catalog.selectedSymbol,model:selectedModel,stakeCents:DIAGNOSTIC_STAKE_CENTS,maxRounds:DIAGNOSTIC_ROUNDS,lossCents:DIAGNOSTIC_LOSS_CENTS,maxStakeCents:DIAGNOSTIC_STAKE_CENTS,exposureCents:DIAGNOSTIC_STAKE_CENTS*3,maxDurationSeconds:DIAGNOSTIC_SECONDS}:buildSettings(cents(config.stake));
        if(brokerMode){
            if(!account.ready||!account.kind||verifiedBalance===null||verifiedBalance<=0)throw Error('A fresh positive selected-account balance is required.');
            if(settings.stakeCents<ACCOUNT_PLANNING_MIN_STAKE_CENTS)throw Error('Stake below the USD options planning floor.');
            if(settings.stakeCents*3>verifiedBalance)throw Error('Three-contract stake exceeds the verified balance.');
            const transport=createBrokerTransport(account.id,account.kind,!diagnostic&&account.kind==='demo') as unknown as BrokerTransport;
            const id=crypto.randomUUID(),scope:LedgerScope=`${account.kind}:${account.id}`;let savedCount=0;
            if(!diagnostic&&account.kind==='demo'){
                brokerRef.current=null;
                const runner=new LocalDemoSession(transport,settings.symbol,settings.model,report=>{setLocalReport(report);const next=runner.normalState();if(next.rounds.length>savedCount){savedCount=next.rounds.length;persistReport(scope,id,brokerTotals(next.rounds));}setBroker(next);},undefined,undefined,undefined,sampleSize,!!settings.recovery,settings);
                localRef.current=runner;setExecution('account');setLocalReport(runner.snapshot());setBroker(runner.normalState());void runner.start();return;
            }
            localRef.current=null;setLocalReport(null);
            const runner=new BrokerSession(transport,settings,next=>{if(next.rounds.length>savedCount){savedCount=next.rounds.length;persistReport(scope,id,brokerTotals(next.rounds));}setBroker(next);},undefined,undefined,diagnostic?sampleSize:null);
            brokerRef.current=runner;setExecution('account');setBroker(runner.snapshot());void runner.start();
        }else {const id=crypto.randomUUID(),next=simulator.start(settings);paperRunId.current=id;paperSavedCount.current=0;setExecution('paper');setPaper(next);}
    }catch(error){setPaperError(error instanceof Error?error.message:'Invalid trading settings');}};
    const runLocal=(recovery=false)=>{try{
        if(!brokerMode||!account.ready||account.kind!=='demo'||verifiedBalance===null||verifiedBalance<DIAGNOSTIC_STAKE_CENTS*3||!predictionActive||!upcoming||locked||simulator.snapshot().running||brokerRef.current?.snapshot().running||localRef.current?.snapshot().running)return;
        setPaperError('');
        const transport=createBrokerTransport(account.id,'demo',true) as unknown as BrokerTransport;
        const runner=new LocalDemoSession(transport,catalog.selectedSymbol,selectedModel,setLocalReport,undefined,undefined,undefined,sampleSize,recovery);
        localRef.current=runner;setLocalReport(runner.snapshot());void runner.start();
    }catch(error){setPaperError(error instanceof Error?error.message:'Unable to start local Demo test');}};
    const stop=()=>{if(localRef.current?.snapshot().running)localRef.current.stop();else if(brokerMode)brokerRef.current?.stop();else setPaper(simulator.stop());};
    const resume=()=>{if(brokerMode)brokerRef.current?.resume();else setPaper(simulator.resume());};
    const reconcile=async()=>{if(locked||!account.ready||!account.kind)return;setReconciling(true);try{const n=await (createBrokerTransport(account.id,account.kind) as unknown as BrokerTransport).reconcile();setPaperError(n?n+' unresolved purchase(s) remain. Verify the account statement before restarting.':'Known pending purchases reconciled; check your statement for prior session P/L.');}catch(e){setPaperError(e instanceof Error?e.message:'Reconciliation failed');}finally{setReconciling(false);}};
    const canStart=!locked&&predictionActive&&!!upcoming&&(!brokerMode||(account.ready&&verifiedBalance!==null&&verifiedBalance>0&&Math.round(Number(config.stake)*100)>=ACCOUNT_PLANNING_MIN_STAKE_CENTS&&Math.round(Number(config.stake)*100)*3<=verifiedBalance));
    const canResume=!!activeState?.paused&&predictionActive&&!!upcoming&&(!brokerMode||account.ready);
    const canStop=localRunning||!!(activeState?.running||activeState?.paused);
    const stopping=!!(brokerMode&&broker?.running&&broker.reason.includes('waiting for confirmations'));
    const runLabel=activeState?.paused?'Accept loss & resume':brokerMode?'Run '+(account.kind==='real'?'real':'demo')+' trading':'Run simulation';
    const controls = <div className='mh-actions'>
        <button type='button' className='mh-run' disabled={activeState?.paused?!canResume:!canStart} aria-describedby='mh-unavailable' onClick={activeState?.paused?resume:()=>run()}><span aria-hidden='true'>▶</span> {runLabel}</button>
        <button type='button' className='mh-stop' disabled={!canStop||stopping} onClick={stop}>{stopping?'Stopping…':'Stop'}</button>
        <button type='button' className='mh-reset' disabled={locked} onClick={reset}>Reset</button>
    </div>;
    return <main ref={workspaceRef} className={'match-hunter'+(reports?' mh-show-reports':'')} aria-label='Match Hunter workspace'>
        <div ref={scrollRef} className='mh-scroll-content'>
        <div className='mh-heading'><div><h1>Match Hunter</h1><p>Digit Matches · Three-digit predictions</p></div><span className='mh-badge' role='status'>{status}</span></div>
        <p className='mh-notice' id='mh-unavailable'>{brokerMode?(account.kind==='real'?'REAL ACCOUNT · Run places real-money orders. ':'DERIV ACCOUNT · Run places broker orders. ')+(account.ready?'Three distinct purchases are not atomic. Demo Engine B reconciles verified late results; Real Engine A waits for confirmed settlements.':'Connect a verified USD Options account. No automatic switch to another account.'):'Paper simulation · Virtual starting balance '+(runningPreview&&paper.config?usd(paper.config.startingBalanceCents??PAPER_START_BALANCE*100):config.paperBalance.trim()?String.fromCharCode(36)+config.paperBalance:'not set')+'; assumed 9× payout. No broker purchases.'}</p>
        <div className='mh-workspace'>
            <div className='mh-mobile-financial'><FinancialHeadlines session={brokerMode?(reportBroker?.balanceReady?reportBroker.profitCents:null):paper.config?paper.profitCents:null} overall={overall}/></div>
            <section className='mh-card mh-visual' aria-label='Live prediction visualization'>
                <div className='mh-market'>{market('Scanned market')}<div><strong aria-label='Latest observed quote'>{feed.latestTick?.quote??'—'}</strong><p>{feed.sampleCount.toLocaleString()} / {sampleSize.toLocaleString()} ticks · {feed.status==='streaming'&&!stale?'Streaming':'Not streaming'}</p></div></div>
                {marketStatus&&<div className='mh-feed-warning' role='status'><p>{fault || (stale?'No fresh ticks received recently.':catalog.phase==='empty'?'No open volatility markets available.':feed.historyError||'History unavailable; showing received ticks only.')}</p><button type='button' onClick={()=>{setPaper(simulator.stop('Feed reconnect requested'));brokerRef.current?.stop('Feed reconnect requested');localRef.current?.stop('Feed reconnect requested');catalog.reloadMarkets();}}>Reconnect market feed</button></div>}
                {feed.historyPhase==='loading'&&<p role='status'>Loading historical tick sample…</p>}
                <DigitCircles snapshot={snapshot}/>
                <div className='mh-legend'><span><i className='most'/>Most</span><span><i className='second'/>2nd most</span><span><i className='less'/>2nd least</span><span><i className='least'/>Least</span><span><i className='prediction'/>Predicted</span><span><i className='actual'/>Actual</span></div>
                <div className='mh-history'><span>Recent digits</span>{snapshot?.recent.length ? <div className='mh-recent' aria-label='Recent digits oldest to newest'>{snapshot.recent.map((digit,index)=><span className={index===snapshot.recent.length-1?'latest':''} key={index}>{digit}</span>)}</div> : <p>No tick history yet.</p>}</div>
            </section>
            <section className='mh-card mh-performance' aria-label='Prediction performance'>
                <header><h2>Prediction Performance</h2><span className='mh-badge'>{metrics?.accuracy==null?'—':metrics.accuracy.toFixed(1)+'%'} accuracy</span></header>
                <div className='mh-prediction-pair'><Metric label='Last prediction' value={evaluated?.forecast.digits.join(' · ')??'—'}/><Metric label='Actual outcome' value={evaluated?evaluated.actual+(evaluated.hit?' — Correct':' — Miss'):snapshot?.actual??'—'}/></div>
                <div className='mh-metrics'><Metric label='Total evaluated' value={metrics?.total??0}/><Metric label='Correct / Miss' value={metrics?metrics.correct+' / '+metrics.missed:'0 / 0'}/><Metric label='Current streak' value={metrics?.streak?Math.abs(metrics.streak)+(metrics.streak>0?' correct':' missed'):'—'}/><Metric label='Longest miss streak' value={metrics?.longestMiss??0}/><Metric label='Skipped intervals' value={performance?.skipped??0}/><Metric label='vs. random baseline' value={metrics?.accuracy==null?'—':(metrics.accuracy>=30?'+':'')+(metrics.accuracy-30).toFixed(1)+' pp'}/></div>
                <div className='mh-baseline'><span>Random baseline: 30%</span><span>{brokerMode?'Break-even depends on actual broker payouts':'Paper break-even: '+(3/PAPER_PAYOUT_MULTIPLIER*100).toFixed(2)+'%'}</span></div>
                <AccuracyChart metrics={metrics}/>
                <div className='mh-model-comparison'><h3>Live model comparison</h3><p>Same evaluated ticks for every model. Changing the selected model preserves this comparison.</p>{MODELS.map(model=>{const m=performance?.metrics[model];return <div key={model} className='mh-model-row' data-selected={selectedModel===model}><span>{MODEL_NAMES[model]}{selectedModel===model?' · selected':''}</span><strong>{m?.accuracy==null?'—':m.accuracy.toFixed(1)+'%'}</strong><small>{m?.total??0} evaluated</small></div>;})}</div>
                <p>Session-local statistics reset when the market, sample size or connection changes. Skipped intervals are excluded from accuracy and break streaks.</p>
                <p>Prediction accuracy is measured separately from trading results. Statistical estimates are not guarantees.</p>
            </section>
            <section className='mh-card mh-preview' aria-label='Next round preview'>
                <header><h2>Next Round Preview</h2><span className='mh-badge'>{runningPreview?'Upcoming':'New session'}</span></header><div className='mh-recovery-preview' data-state={preview.state} role='status'><SettingsIcon kind='recovery'/><div><strong>{recoveryLabel}</strong><small>{preview.state==='active'?'Cycle losses '+usd(preview.loss)+' · independent of overall session P/L':preview.state==='paused'?'Accept the cycle loss to resume at base stake.':preview.state==='blocked'?'Configured risk limits take precedence over recovery.':recoveryEnabled?'A losing round starts a new recovery cycle.':'Fixed base stake after each round.'}</small></div></div>
                <RecoverySwitch label='Martingale recovery' description='Cumulative loss recovery · adjust limits in Recovery Strategy.' checked={recoveryEnabled} disabled={locked} onChange={v=>update('recovery',v)}/>
                <div className='mh-next'><span>Next digits</span><div aria-label={upcoming?'Upcoming predicted digits':'No upcoming prediction'}>{(upcoming?.digits??['—','—','—']).map((digit,i)=><span key={i}>{digit}</span>)}</div></div>
                <p>{upcoming?'Experimental ranking · uncalibrated':feed.sampleCount<MIN_PREDICTION_TICKS?'Warming up · at least 100 observed ticks required':'Awaiting a fresh verified live tick'}</p>
                <div className='mh-metrics mh-preview-values'><Metric label='Next stake / digit' value={previewMoney(preview.stake)}/><Metric label='Combined stake (×3)' value={previewMoney(preview.cost)}/><Metric label={brokerMode?'Estimated gross payout if hit':'Assumed paper payout'} value={previewMoney(preview.payout)}/><Metric label={brokerMode?'Estimated round net if hit':'Paper net if hit'} value={previewMoney(preview.net,true)}/><Metric label='Potential loss' value={preview.cost===null?'—':signed(-preview.cost)}/><Metric label='Unrecovered cycle loss' value={usd(preview.loss)}/><Metric label='Cycle net if hit' value={previewMoney(preview.cycleNet,true)}/><Metric label='Cycle exposure incl. next round' value={previewMoney(preview.cycleExposure)}/></div>
                <p className='mh-preview-basis'>{brokerMode?(preview.basis==='estimate'?'Estimate scales the most recent minimum broker payout ratio to the planned stake. Based on the most recent verified purchase payout; actual payout can differ.':'Awaiting a verified broker purchase; payout estimates are unavailable.'):'Paper payout assumes 9× gross payout on the single winning digit. All three stakes are included in net profit and potential loss.'}</p>
                {brokerMode&&broker?.cooldownMs!==undefined&&broker.cooldownMs>0&&<p className='mh-risk-status' role='status'>API cooldown · {Math.ceil(broker.cooldownMs/1000)}s</p>}
                {activeState?.config&&activeState.running&&<p className='mh-risk-status'>Risk status: {brokerMode&&!broker?.balanceReady?'Verifying account':prospectiveRisk(activeState.config,activeState,Date.now())??'Within configured limits'}</p>}<p className='mh-paper-label'>{brokerMode?(broker?.reason??'Ready for connected account trading'):(paper.paused?'Simulation paused':paper.running?'Running simulation':'Simulation stopped')+' · '+paper.reason}</p>{paperError&&<p role='alert'>{paperError}</p>}<div className='mh-desktop-actions'>{controls}</div>
            </section>
            <div className='mh-config' aria-label='Trading configuration'>
                <DiagnosticsPanel snapshot={brokerMode?reportBroker?.diagnostics:undefined} canRun={!locked&&brokerMode&&account.ready&&account.kind==='demo'&&verifiedBalance!==null&&verifiedBalance>=DIAGNOSTIC_STAKE_CENTS*3&&predictionActive&&!!upcoming} running={!!(reportBroker?.running&&reportBroker.diagnostics)} reason={reportBroker?.reason??''} onRun={()=>run(true)}/>
                <LocalDemoPanel report={brokerMode&&localReport?.accountId===account.id?localReport:null} baseline={brokerMode?reportBroker?.diagnostics:undefined} canRun={!locked&&brokerMode&&account.ready&&account.kind==='demo'&&verifiedBalance!==null&&verifiedBalance>=DIAGNOSTIC_STAKE_CENTS*3&&predictionActive&&!!upcoming} onRun={runLocal} onStop={()=>localRef.current?.stop()}/>
                <PairedDemoPanel/>
                <details className='mh-card mh-setting-card mh-setting-setup' open><SettingsHeader kind='setup' title='Trade Setup' description={(config.stake||'—')+' / digit · '+(config.rounds||'—')+' rounds'}/>
                    <div className='mh-fields'><label className='mh-field'><span>Execution mode</span><select value={brokerMode?'account':'paper'} disabled={locked} onChange={e=>{setExecution(e.target.value as 'account'|'paper');setPaperError('');}}><option value='account'>Deriv account (Real or Demo)</option><option value='paper'>Paper simulation</option></select></label><div className={'mh-mode-note '+(brokerMode?'mh-mode-account':'mh-mode-paper')}><SettingsIcon kind={brokerMode?'account':'paper'}/><div><strong>{brokerMode?'Deriv account':'Paper simulation'}</strong><small>{brokerMode?account.kind==='demo'?'Engine B · automatic execution diagnostics.':'Engine A · confirmed settlement.':'Practise with virtual funds, no broker orders.'}</small></div></div>{brokerMode&&<><p>{account.ready?String(account.kind).toUpperCase()+' · '+account.id:'Connect a verified USD Deriv account'}</p><button type='button' disabled={locked||!account.ready} onClick={()=>void reconcile()}>Reconcile known pending purchases</button></>}{market('Volatility market')}{brokerMode&&<div className='mh-paper-plan'><div className='mh-mode-note mh-mode-account'><SettingsIcon kind='risk'/><div><strong>Account stake planner</strong><small>Uses the selected account balance and configured loss scenario; does not start trading.</small></div></div><div className='mh-metrics'><Metric label='Verified account balance' value={verifiedBalance===null?'—':usd(verifiedBalance)}/><Metric label='Planning loss budget' value={accountPlan?.recommendation?usd(accountPlan.recommendation.budgetCents):'—'}/><Metric label='Suggested stake / digit' value={accountPlan?.recommendation?.stakeCents!=null?usd(accountPlan.recommendation.stakeCents):'—'}/><Metric label='Target consecutive misses' value={accountPlan?.recommendation?.targetRounds??'—'}/></div>{number('stressRounds','Target consecutive misses',false,'1')}{balanceError&&<p role='alert'>{balanceError}</p>}{accountPlan?.error&&<p role='status'>{accountPlan.error}</p>}{verifiedBalance===0&&<p role='status'>The selected account has no available balance.</p>}{verifiedBalance!==null&&verifiedBalance>0&&accountPlan?.recommendation?.stakeCents===null&&<p role='status'>No feasible stake under these planning limits.</p>}{config.recovery&&<p role='status'>Starting stake is automatically filled using a modeled 9× gross payout and the selected miss-streak target. Actual recovery stakes use verified purchase payouts; the modeled budget is not an enforced stop loss.</p>}<button type='button' disabled={locked||!accountKey} onClick={()=>refreshBalance(n=>n+1)}>Refresh account balance</button><button type='button' className='mh-plan-apply' disabled={locked||accountPlan?.recommendation?.stakeCents==null} onClick={()=>{const stake=accountPlan?.recommendation?.stakeCents;if(stake!=null&&!locked){appliedStake.current='';setConfig(previous=>({...previous,stake:(stake/100).toFixed(2)}));}}}>Use suggested stake</button><p>Stress test, not a prediction. The modeled loss budget is at most {RECOMMENDATION_BUDGET_PERCENT}% of balance, not an enforced session stop. Actual broker stake limits still apply.</p></div>}<div className='mh-metrics'>{!brokerMode&&number('paperBalance','Virtual starting balance (USD)')}{number('stake','Base stake / digit')}{number('rounds','Maximum rounds',false,'1')}</div>{!brokerMode&&<div className='mh-paper-plan'><div className='mh-mode-note mh-mode-paper'><SettingsIcon kind='risk'/><div><strong>Paper stake planner</strong><small>Stress-test consecutive misses before running.</small></div></div>{number('stressRounds','Target consecutive misses',false,'1')}{paperPlan?.error?<p role='status'>{paperPlan.error}</p>:paperPlan?.recommendation&&<><div className='mh-metrics'><Metric label='Suggested stake / digit' value={paperPlan.recommendation.stakeCents===null?'No feasible stake':usd(paperPlan.recommendation.stakeCents)}/><Metric label='Planning loss budget' value={usd(paperPlan.recommendation.budgetCents)}/>{paperPlan.recommendation.projection&&<Metric label='Target scenario drawdown' value={usd(paperPlan.recommendation.projection.drawdownCents)}/>}</div><button type='button' className='mh-plan-apply' disabled={locked||paperPlan.recommendation.stakeCents===null} onClick={()=>{const stake=paperPlan.recommendation?.stakeCents;if(stake!=null)update('stake',(stake/100).toFixed(2));}}>Use suggested stake</button><p>Uses at most {RECOMMENDATION_BUDGET_PERCENT}% of starting virtual balance and tighter configured limits, without relying on a recovery reset. No feasible stake means the target or limits cannot fit even the minimum stake.</p>{paperPlan.selected?<><div className='mh-metrics'><Metric label='Selected stake: consecutive misses' value={paperPlan.selected.rounds}/>{paperPlan.selectedTarget&&<Metric label='Selected target scenario loss' value={usd(paperPlan.selectedTarget.drawdownCents)}/>}<Metric label='Projected drawdown' value={usd(paperPlan.selected.drawdownCents)}/><Metric label='Remaining virtual balance' value={usd(paperPlan.selected.remainingCents)}/><Metric label='Largest stake / digit' value={usd(paperPlan.selected.largestStakeCents)}/></div><p>Full session scenario ends: {paperPlan.selected.reason}. Time limits are excluded.</p>{paperPlan.selectedTarget&&(paperPlan.selectedTarget.rounds<paperPlan.recommendation.targetRounds||paperPlan.selectedTarget.drawdownCents>paperPlan.recommendation.budgetCents)?<p className='mh-risk-help' role='status'>Selected stake exceeds the planning budget or does not fit the requested miss streak within the configured limits.</p>:null}</>:paperPlan.selectedError&&<p role='status'>{paperPlan.selectedError}</p>}<p>Hypothetical all-loss scenario from a fresh balance, not a forecast or guarantee. Paper only.</p></>}</div>}<div className='mh-metrics mh-three'><Metric label='Digits' value='3'/><Metric label='Type' value='Matches'/><Metric label='Duration' value='1 tick'/></div></div>
                </details>
                <details className='mh-card mh-recovery mh-setting-card mh-setting-recovery'>
                    <SettingsHeader kind='recovery' title='Recovery Strategy' description={config.recovery?(config.unlimited?'On · Unlimited attempts':'On · '+config.attempts+' recovery attempts'):'Off · Fixed stake'}/>
                    <div className='mh-fields'>
                        <RecoverySwitch label='Cumulative loss recovery' description='Increase the next stake after a losing round, even when session profit is positive.' checked={config.recovery} disabled={locked} onChange={v=>update('recovery',v)}/>
                        {config.recovery&&<div className='mh-recovery-options'>
                            <label className='mh-field'><span>Recovery profit target</span><select value={config.targetMode} disabled={locked} onChange={e=>update('targetMode',e.target.value as 'base'|'custom')}><option value='base'>Original base-round profit</option><option value='custom'>Custom profit target</option></select></label>
                            {config.targetMode==='custom'&&number('target','Custom profit target (USD)')}
                            <RecoverySwitch label='No recovery attempt limit' description='Keep recovering until the cycle is recovered or a risk limit is reached.' checked={config.unlimited} disabled={locked} onChange={v=>update('unlimited',v)}/>
                            {!config.unlimited&&number('attempts','Maximum recovery attempts (after initial miss)',false,'1')}
                            {number('recoveryLoss','Recovery cycle loss limit (optional)')}
                            {(!config.unlimited||!!config.recoveryLoss.trim())&&<label className='mh-field'><span>Limit action</span><select disabled={locked} value={config.action} onChange={e=>update('action',e.target.value)}><option value='reset'>Accept loss and reset</option><option value='pause'>Pause</option><option value='stop'>Stop</option></select></label>}
                            <p>Reset to base after a successful recovery. Unlimited attempts do not override available balance, maximum rounds or other risk limits. Pausing requires accepting the existing cycle loss before resuming.</p>
                        </div>}
                    </div>
                </details>
                <details className='mh-card mh-risk mh-setting-card mh-setting-risk'><SettingsHeader kind='risk' title='Risk Limits' description={config.takeEnabled?(config.takeMode==='wins'?config.takeWins+' winning rounds':(config.take?'Target '+String.fromCharCode(36)+config.take:'Set profit target'))+(config.trailing?' · Trailing on':''):config.trailing?'Session protection · Trailing on':'Configure session protection'}/><div className='mh-fields mh-metrics'><div className='mh-take-config' data-enabled={config.takeEnabled}>
                    <div className='mh-take-heading'><SettingsIcon kind='trophy'/><div><strong>Take Profit</strong><small>Choose how to finish your session.</small></div></div>
                    <RecoverySwitch label='Enable take profit' description='Stop automatically at your chosen goal.' checked={config.takeEnabled} disabled={locked} onChange={v=>update('takeEnabled',v)}/>
                    {config.takeEnabled&&<>
                        <div className='mh-take-modes' role='group' aria-label='Take profit mode'>
                            <button type='button' aria-pressed={config.takeMode==='manual'} disabled={locked} onClick={()=>update('takeMode','manual')}><SettingsIcon kind='coins'/><strong>Manual</strong><small>Profit amount</small></button>
                            <button type='button' aria-pressed={config.takeMode==='wins'} disabled={locked} onClick={()=>update('takeMode','wins')}><SettingsIcon kind='trophy'/><strong>Round Wins</strong><small>Count wins</small></button>
                        </div>
                        {config.takeMode==='manual'?number('take','Target profit (USD)'):number('takeWins','Target winning rounds',false,'1')}
                        <p className='mh-take-hint'>{config.takeMode==='manual'?'Stop when settled session net profit reaches your target.':'Count cumulative settled winning rounds, not consecutive wins or individual contracts. Losses do not reset the count.'}</p>
                        {config.takeMode==='wins'&&<p className='mh-risk-help'>Maximum rounds and financial risk limits still apply. Wins do not guarantee net profit.</p>}
                    </>}
                </div>{number('loss','Stop loss')}{number('maxStake','Maximum stake / digit')}{number('exposure','Maximum total exposure')}{number('balance','Minimum balance')}{number('drawdown','Maximum drawdown from peak')}{number('cycleExposure','Maximum cycle exposure')}{number('duration','Session time limit (seconds)',false,'1')}<div className='mh-risk-trailing'><div className='mh-risk-trailing-heading'><div><strong>Trailing profit stop</strong><small>Stop after a configured drop from peak profit.</small></div><button type='button' role='switch' aria-label='Enable trailing profit stop' aria-checked={config.trailing} disabled={locked} className='mh-trailing-switch' onClick={()=>update('trailing',!config.trailing)}><span aria-hidden='true'/></button></div>{config.trailing&&<div className='mh-metrics'>{number('activation','Activation profit (USD)')}{number('drop','Allowed drop (USD)')}{locked&&activeState?.config&&<p className='mh-risk-help' role='status'>{trailingThreshold(activeState.config,activeState)===null?'Awaiting activation profit':'Active · stop threshold '+signed(trailingThreshold(activeState.config,activeState)!)}</p>}<p className='mh-risk-help'>Based on settled session profit. A full round can cross the threshold before stopping.</p></div>}</div><p className='mh-risk-help'>Other blank limits are disabled. A prospective full-round loss must fit the remaining risk allowance. Time limit stops new rounds; pending contracts may still settle after stopping.</p></div></details>
                <details className='mh-card mh-setting-card mh-setting-prediction'><SettingsHeader kind='prediction' title='Prediction Settings' description={config.sample+' ticks · '+MODEL_NAMES[selectedModel]}/><div className='mh-fields'>
                    <label className='mh-field'><span>Historical sample size</span><select value={config.sample} disabled={locked} onChange={e=>update('sample',e.target.value)}>{['500','1000'].map(n=><option key={n} value={n}>{n} ticks</option>)}<option value='2000' disabled>2000 ticks (planned)</option></select></label>
                    <label className='mh-field'><span>Prediction model (experimental)</span><select value={config.model} disabled={locked} onChange={e=>update('model',e.target.value)}><option value='ensemble'>Frequency + Markov ensemble</option><option value='frequency'>Frequency momentum</option><option value='mean'>Mean reversion</option></select></label>
                    {number('confidence','Minimum confidence (%) — not active',true)}
                </div></details>
            </div>
            {brokerMode?<BrokerReports tab={tab} setTab={setTab} close={closeReports} broker={reportBroker} account={account.id} overall={overall} error={paperError}/>:<ReportPanel tab={tab} setTab={setTab} close={closeReports} paper={paper} overall={overall} error={paperError}/>}
        </div>
        </div>
        <div className='mh-mobile-actions' role='group' aria-label='Mobile execution controls'>
            {reports&&<ReportFooter drawdown={reportState?reportState.peakCents-reportState.balanceCents:0} nextStake={reportState?.running?reportState.nextStakeCents:null} balance={brokerMode?(reportBroker?.balanceReady?reportBroker.balanceCents:null):paper.balanceCents}/>}
            <button className='mh-open-reports' type='button' aria-expanded={reports} onClick={reports?closeReports:openReports}>
                <strong>{reports?'← Back to Match Hunter':'Show Reports'}</strong><span>{reports?'Return to trading':'Summary · Transactions · Journal ↗'}</span>
            </button>
            {controls}
        </div>
    </main>;
}
