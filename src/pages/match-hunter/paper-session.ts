import type { PredictionFrame, PredictionModel, Forecast } from './prediction-engine';
import { paperLegs, type PaperLeg } from './round-settlement';
import { recoveryStake, recordRecovery, emptyRecovery, acceptRecoveryLoss, type RecoveryConfig, type RecoveryState } from './recovery';
import { prospectiveRisk, terminalRisk, validateTakeProfit, type RiskConfig } from './paper-risk';
import type { AnalyzerTick } from '../../features/digit-analyzer/types/digit-analyzer.types';

export const PAPER_PAYOUT_MULTIPLIER = 9;
export const PAPER_START_BALANCE = 1000;
export const MAX_PAPER_BALANCE_CENTS = 100_000_000; // $1m; bounded integer-cent simulation
export type PaperConfig = RiskConfig & Readonly<{symbol:string; model:PredictionModel; stakeCents:number; startingBalanceCents?:number; recovery?:RecoveryConfig}>;
export type PaperRound = Readonly<{number:number; recoveryAttempt:number; settledAt:number; balanceAfterCents:number; forecast:Forecast; outcomeId:string; actual:number; hit:boolean; stakeCents:number; payoutCents:number; profitCents:number;legs:readonly PaperLeg[]}>;
export type PaperState = Readonly<{running:boolean; paused:boolean; startedAt:number|null; endedAt:number|null; totalStakeCents:number; totalPayoutCents:number; largestStakeCents:number; longestLossStreak:number; lossStreak:number; recovery:RecoveryState; nextStakeCents:number; pendingStakeCents:number; reason:string; config:PaperConfig|null; pending:Forecast|null; balanceCents:number; profitCents:number; peakCents:number; drawdownCents:number; wins:number; losses:number; voided:number; rounds:readonly PaperRound[]; journal:readonly string[]}>;
const initial = ():PaperState=>({running:false,paused:false,startedAt:null,endedAt:null,totalStakeCents:0,totalPayoutCents:0,largestStakeCents:0,longestLossStreak:0,lossStreak:0,recovery:emptyRecovery(),nextStakeCents:0,pendingStakeCents:0,reason:'Ready for paper simulation',config:null,pending:null,balanceCents:PAPER_START_BALANCE*100,profitCents:0,peakCents:PAPER_START_BALANCE*100,drawdownCents:0,wins:0,losses:0,voided:0,rounds:[],journal:[]});
export function validatePaperConfig(config:PaperConfig):number {
    const startingBalance=config.startingBalanceCents??PAPER_START_BALANCE*100;
    if(!Number.isSafeInteger(startingBalance)||startingBalance<1||startingBalance>MAX_PAPER_BALANCE_CENTS)throw Error('Enter a virtual starting balance from $0.01 to $1,000,000');
    const money=(n:number)=>Number.isSafeInteger(n)&&n>0&&n<=startingBalance;
        if(!config.symbol||!money(config.stakeCents)||!Number.isInteger(config.maxRounds)||config.maxRounds<1||config.maxRounds>2000)throw new Error('Enter a positive stake and 1–2000 rounds');
        validateTakeProfit(config);
        for(const limit of [config.takeCents,config.lossCents,config.maxStakeCents,config.exposureCents,config.minBalanceCents,config.drawdownLimitCents,config.cycleExposureCents])if(limit!==undefined&&!money(limit))throw new Error('Risk limits must be positive and at most the virtual starting balance');
        const activation=config.trailingActivationCents,drop=config.trailingDropCents;
        if((activation!==undefined||drop!==undefined)&&(activation===undefined||drop===undefined||!money(activation)||!money(drop)))throw Error('Enter positive trailing activation and allowed drop amounts');
        if(config.maxDurationSeconds!==undefined&&(!Number.isSafeInteger(config.maxDurationSeconds)||config.maxDurationSeconds<1||config.maxDurationSeconds>86400))throw Error('Session duration must be 1–86400 seconds');
        if(config.recovery){const r=config.recovery;if((r.maxAttempts!==null&&(!Number.isInteger(r.maxAttempts)||r.maxAttempts<1||r.maxAttempts>2000))||!['reset','pause','stop'].includes(r.action)||[r.targetCents,r.lossLimitCents].some(n=>n!==undefined&&!money(n)))throw Error('Invalid recovery settings');}
    return startingBalance;
}
export class PaperSession {
    constructor(private readonly now:()=>number=Date.now){}
    private state=initial();
    private lastId:string|null=null;
    snapshot(){return this.state;}
    private event(message:string){this.state={...this.state,journal:[...this.state.journal,message].slice(-200)};}
    reset(){if(this.state.running||this.state.paused)return this.state;this.lastId=null;return this.state=initial();}
    start(config:PaperConfig){
        if(this.state.running||this.state.paused)throw new Error('A paper session is already active');
        const startingBalance=validatePaperConfig(config);
        this.lastId=null;
        this.state={...initial(),balanceCents:startingBalance,peakCents:startingBalance,running:true,startedAt:this.now(),nextStakeCents:config.stakeCents,config:{...config,startingBalanceCents:startingBalance,recovery:config.recovery?{...config.recovery}:undefined},reason:'Waiting for a new eligible forecast'};
        this.event('Paper session started with '+(startingBalance/100).toFixed(2)+' virtual USD; assumed 9× payout, virtual USD only.');
        return this.state;
    }
    stop(reason='Stopped by user'){
        if(!this.state.running&&!this.state.paused)return this.state;
        if(this.state.pending){this.state={...this.state,pending:null,pendingStakeCents:0,voided:this.state.voided+1};this.event('Pending virtual round canceled; no simulated debit or credit.');}
        this.state={...this.state,running:false,paused:false,endedAt:this.now(),reason};this.event(reason);return this.state;
    }
    checkTime(){
        const s=this.state;if(!s.config||(!s.running&&!s.paused))return s;
        if(s.config.maxDurationSeconds!==undefined&&s.startedAt!==null&&this.now()-s.startedAt>=s.config.maxDurationSeconds*1000){
            // Do not cancel an already armed round solely due to the time limit;
            // settle its observed outcome, then disallow any next round.
            if(!s.pending)return this.stop('Session time limit reached');
        }
        return s;
    }
    resume(){
        if(!this.state.paused||!this.state.config)return this.state;
        const limit=terminalRisk(this.state.config,this.state,this.now());if(limit)return this.stop(limit);
        // A pause at a recovery limit requires explicit acknowledgement of the loss.
        // Preserve the actual session P/L and start a new recovery cycle at base.
        this.state={...this.state,paused:false,running:true,recovery:acceptRecoveryLoss(this.state.recovery),nextStakeCents:this.state.config.stakeCents,reason:'Resumed; prior cycle loss accepted'};
        this.event(this.state.reason);const risk=prospectiveRisk(this.state.config!,this.state,this.now());return risk?this.stop(risk):this.state;
    }
    accept(tick:AnalyzerTick,frame:PredictionFrame){
        const s=this.state,c=s.config;
        if(!s.running||!c||tick.id===this.lastId)return s;
        this.lastId=tick.id;
        if(!tick.id.startsWith(c.symbol+':'))return this.stop('Market changed');
        if(s.pending){
            const evaluated=frame.evaluated;
            if(!evaluated||evaluated.forecast.sourceId!==s.pending.sourceId||evaluated.outcomeId!==tick.id||evaluated.forecast.model!==c.model||evaluated.actual!==tick.digit){
                this.state={...s,pending:null,pendingStakeCents:0,voided:s.voided+1};
                this.event('Unverified interval: virtual round voided.');
            }else{
                const legs=paperLegs(s.pending.digits,tick.digit,s.pendingStakeCents,PAPER_PAYOUT_MULTIPLIER);
                const hit=legs.some(l=>l.hit),payout=legs.reduce((sum,l)=>sum+l.payoutCents,0),profit=legs.reduce((sum,l)=>sum+l.profitCents,0);
                const balance=s.balanceCents+profit,peak=Math.max(s.peakCents,balance);
                const lossStreak=hit?0:s.lossStreak+1;
                const round:PaperRound={number:s.wins+s.losses+1,recoveryAttempt:s.recovery.lossCents>0?s.recovery.attempts+1:0,settledAt:this.now(),balanceAfterCents:balance,forecast:s.pending,outcomeId:tick.id,actual:tick.digit,hit,stakeCents:s.pendingStakeCents,payoutCents:payout,profitCents:profit,legs};
                this.state={...s,pending:null,pendingStakeCents:0,totalStakeCents:s.totalStakeCents+3*s.pendingStakeCents,totalPayoutCents:s.totalPayoutCents+payout,largestStakeCents:Math.max(s.largestStakeCents,s.pendingStakeCents),lossStreak,longestLossStreak:Math.max(s.longestLossStreak,lossStreak),balanceCents:balance,profitCents:s.profitCents+profit,peakCents:peak,drawdownCents:Math.max(s.drawdownCents,peak-balance),wins:s.wins+Number(hit),losses:s.losses+Number(!hit),rounds:[...s.rounds,round].slice(-2000)};
                this.event('Round '+round.number+': '+(hit?'match':'miss')+' · '+(profit/100).toFixed(2)+' virtual USD');
                if(c.recovery){
                    const result=recordRecovery(s.recovery,profit,c.recovery);
                    this.state={...this.state,recovery:result.state,nextStakeCents:recoveryStake(c.stakeCents,result.state.lossCents,c.recovery.targetCents,PAPER_PAYOUT_MULTIPLIER)};
                    if(result.state.lossCents>0)this.event('Recovery active · next attempt '+(result.state.attempts+1)+' · next stake '+(this.state.nextStakeCents/100).toFixed(2)+' virtual USD per digit');
                    else if(s.recovery.lossCents>0)this.event('Recovery cycle cleared · base stake restored.');
                    const hardStop=terminalRisk(c,this.state,this.now());if(hardStop)return this.stop(hardStop);
                    if(result.limit){
                        this.event('Recovery limit reached · unrecovered '+(result.state.lossCents/100).toFixed(2)+' virtual USD');
                        if(c.recovery.action==='stop')return this.stop('Recovery limit reached');
                        if(c.recovery.action==='pause'){
                            this.state={...this.state,running:false,paused:true,reason:'Recovery limit reached; resume accepts the cycle loss and resets stake'};
                            this.event(this.state.reason);return this.state;
                        }
                        this.state={...this.state,recovery:acceptRecoveryLoss(result.state),nextStakeCents:c.stakeCents};
                        this.event('Cycle loss accepted; base stake restored.');
                    }
                }
            }
        }
        const next=this.state,stake=next.nextStakeCents;
        const blocked=prospectiveRisk(c,next,this.now());if(blocked)return this.stop(blocked);
        const forecast=frame.upcoming;
        if(forecast&&forecast.symbol===c.symbol&&forecast.model===c.model&&forecast.sourceId===tick.id&&forecast.digits.length===3&&new Set(forecast.digits).size===3&&forecast.digits.every(d=>Number.isInteger(d)&&d>=0&&d<=9)){
            this.state={...next,pending:forecast,pendingStakeCents:stake,reason:'Waiting for next observed tick'};
        }else this.state={...next,reason:'Waiting for an eligible forecast'};
        return this.state;
    }
}
