import type { AnalyzerTick } from '../../features/digit-analyzer/types/digit-analyzer.types';

export type PredictionModel = 'ensemble' | 'frequency' | 'mean';
export type Forecast = Readonly<{
    symbol: string;
    sourceId: string;
    sourceEpoch: number;
    digits: readonly number[];
    scores: readonly number[];
    model: PredictionModel;
}>;
export type EvaluatedPrediction = Readonly<{ forecast: Forecast; outcomeId: string; actual: number; hit: boolean }>;
export type PredictionFrame = Readonly<{ upcoming: Forecast | null; evaluated: EvaluatedPrediction | null }>;
const DIGITS = Array.from({length:10},(_,i)=>i);
export const MIN_PREDICTION_TICKS = 100;
const normalize = (weights: number[]) => {
    const sum = weights.reduce((a,b)=>a+b,0);
    return weights.map(w=>w/sum);
};
const validDigit = (n:number) => Number.isInteger(n)&&n>=0&&n<=9;

/** Experimental ranking scores, NOT calibrated next-tick probabilities.
 * Every model consumes only the window ending at the source observation. */
export function rankDigits(ticks: readonly AnalyzerTick[], model: PredictionModel): number[] {
    if (!ticks.length || ticks.some(t=>!validDigit(t.digit))) throw new Error('Invalid prediction sample');
    const counts = Array(10).fill(1) as number[];
    const recent = Array(10).fill(1) as number[];
    const transition = Array(10).fill(2) as number[];
    const previous = ticks[ticks.length-1].digit;
    for (let i=0;i<ticks.length;i++) {
        const digit=ticks[i].digit;
        counts[digit]++;
        recent[digit]+=Math.exp(-(ticks.length-1-i)/40);
        if(i>0&&ticks[i-1].digit===previous) transition[digit]++;
    }
    const long=normalize(counts), short=normalize(recent), markov=normalize(transition);
    if(model==='frequency') return DIGITS.map(d=>.35*long[d]+.65*short[d]);
    // Contrarian heuristic only: low recent frequency does not make a digit due.
    if(model==='mean') return normalize(DIGITS.map(d=>1/(.05+short[d])));
    if(model==='ensemble') return DIGITS.map(d=>.45*long[d]+.30*short[d]+.25*markov[d]);
    throw new Error('Unknown prediction model');
}

export function forecastNext(symbol:string,ticks:readonly AnalyzerTick[],model:PredictionModel):Forecast|null {
    if(ticks.length<MIN_PREDICTION_TICKS)return null;
    const source=ticks[ticks.length-1];
    const scores=rankDigits(ticks,model);
    // Stable tie ordering rotates by source epoch, not by the unknown outcome.
    const offset=source.epoch%10;
    const digits=DIGITS.slice().sort((a,b)=>scores[b]-scores[a]||(a-offset+10)%10-(b-offset+10)%10).slice(0,3);
    return Object.freeze({symbol,sourceId:source.id,sourceEpoch:source.epoch,model,digits:Object.freeze(digits),scores:Object.freeze(scores)});
}

/** Synchronous state machine: evaluate only the previous frozen forecast, then
 * make a new forecast from the window including the newly arrived observation.
 * Missing/ambiguous cadence, history reload and source changes invalidate pending
 * predictions. Cadence is a conservative screen, not proof of broker tick identity. */
export class PredictionEngine {
    private upcoming:Forecast|null=null;
    private lastId:string|null=null;
    private lastEpoch:number|null=null;
    private frame:PredictionFrame={upcoming:null,evaluated:null};
    constructor(private readonly symbol:string,private readonly model:PredictionModel) {}
    clear():PredictionFrame {
        this.upcoming=null; this.lastId=null; this.lastEpoch=null;
        return this.frame={upcoming:null,evaluated:null};
    }
    accept(tick:AnalyzerTick,ticks:readonly AnalyzerTick[],ready:boolean):PredictionFrame {
        if(!ready||!tick.id.startsWith(this.symbol+':')||ticks[ticks.length-1]?.id!==tick.id)return this.clear();
        if(tick.id===this.lastId)return this.frame;
        if(this.lastEpoch!==null&&tick.epoch<this.lastEpoch)return this.clear();
        const pending=this.upcoming;
        const cadence=/^1HZ\d+V$/.test(this.symbol)?1:2;
        const evaluated=pending&&tick.epoch-pending.sourceEpoch===cadence
            ? Object.freeze({forecast:pending,outcomeId:tick.id,actual:tick.digit,hit:pending.digits.includes(tick.digit)}) : null;
        this.upcoming=forecastNext(this.symbol,ticks,this.model);
        this.lastId=tick.id;this.lastEpoch=tick.epoch;
        return this.frame={upcoming:this.upcoming,evaluated};
    }
}
