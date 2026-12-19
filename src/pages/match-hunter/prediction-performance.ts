import type { AnalyzerTick } from '../../features/digit-analyzer/types/digit-analyzer.types';
import { PredictionEngine, type PredictionFrame, type PredictionModel } from './prediction-engine';

export const MODELS = ['ensemble','frequency','mean'] as const;
export const MODEL_NAMES: Record<PredictionModel,string> = {ensemble:'Frequency + Markov',frequency:'Frequency momentum',mean:'Mean reversion'};
export type AccuracyPoint = Readonly<{ count:number; accuracy:number }>;
export type ModelMetrics = Readonly<{total:number; correct:number; missed:number; streak:number; longestMiss:number; accuracy:number|null; points:readonly AccuracyPoint[]}>;
export type PerformanceFrame = Readonly<{models:Readonly<Record<PredictionModel,PredictionFrame>>; metrics:Readonly<Record<PredictionModel,ModelMetrics>>; skipped:number}>;
const emptyMetrics = ():ModelMetrics=>({total:0,correct:0,missed:0,streak:0,longestMiss:0,accuracy:null,points:[]});
const record = (previous:ModelMetrics,hit:boolean):ModelMetrics=>{
    const total=previous.total+1,correct=previous.correct+Number(hit);
    const streak=hit?Math.max(0,previous.streak)+1:Math.min(0,previous.streak)-1;
    const accuracy=correct/total*100;
    return {total,correct,missed:total-correct,streak,longestMiss:Math.max(previous.longestMiss,-streak),accuracy,
        points:[...previous.points,{count:total,accuracy}].slice(-120)};
};
const breakStreak = (m:ModelMetrics):ModelMetrics => m.streak===0?m:{...m,streak:0};

/** All models run in shadow on the same accepted events. No replay of historical
 * outcomes, no selection of a winner from a different sample. All totals are
 * session-local; a skipped interval breaks continuity, never counts as a miss. */
export class PredictionPerformance {
    private engines:Record<PredictionModel,PredictionEngine>;
    private lastId:string|null=null;
    private frame:PerformanceFrame;
    constructor(symbol:string){
        this.engines={ensemble:new PredictionEngine(symbol,'ensemble'),frequency:new PredictionEngine(symbol,'frequency'),mean:new PredictionEngine(symbol,'mean')};
        this.frame={models:{ensemble:{upcoming:null,evaluated:null},frequency:{upcoming:null,evaluated:null},mean:{upcoming:null,evaluated:null}},metrics:{ensemble:emptyMetrics(),frequency:emptyMetrics(),mean:emptyMetrics()},skipped:0};
    }
    accept(tick:AnalyzerTick,ticks:readonly AnalyzerTick[],ready:boolean):PerformanceFrame{
        if(tick.id===this.lastId)return this.frame;
        this.lastId=tick.id;
        const models={...this.frame.models},metrics={...this.frame.metrics};
        const pending=this.frame.models.ensemble.upcoming!==null;
        for(const model of MODELS)models[model]=this.engines[model].accept(tick,ticks,ready);
        const comparable=MODELS.every(model=>models[model].evaluated?.outcomeId===tick.id);
        const skipped=pending&&!comparable;
        for(const model of MODELS){
            if(comparable)metrics[model]=record(metrics[model],models[model].evaluated!.hit);
            else if(skipped)metrics[model]=breakStreak(metrics[model]);
        }
        return this.frame={models,metrics,skipped:this.frame.skipped+Number(skipped)};
    }
    snapshot():PerformanceFrame{return this.frame;}
}
