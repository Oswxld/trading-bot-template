import { PredictionPerformance, MODELS } from '../prediction-performance';
import type { AnalyzerTick } from '../../../features/digit-analyzer/types/digit-analyzer.types';
const tick=(i:number,digit=i%10):AnalyzerTick=>({id:'R_100:'+(1770000000+i*2)+':'+(i+1),epoch:1770000000+i*2,digit,quote:'123.4'+digit});
const history=Array.from({length:100},(_,i)=>tick(i));
describe('Match Hunter live model performance',()=>{
    it('never scores history, and evaluates all models on the same next tick once',()=>{
        const p=new PredictionPerformance('R_100');
        const initial=p.accept(history[99],history,true);
        expect(initial.metrics.ensemble.total).toBe(0);
        const next=tick(100,initial.models.ensemble.upcoming!.digits[0]);
        const result=p.accept(next,[...history,next],true);
        for(const model of MODELS){
            expect(result.metrics[model].total).toBe(1);
            expect(result.metrics[model].correct+result.metrics[model].missed).toBe(1);
            expect(result.metrics[model].accuracy).toBe(result.models[model].evaluated!.hit?100:0);
        }
        expect(result.metrics.ensemble.correct).toBe(1);
        expect(p.accept(next,[...history,next],true)).toBe(result);
    });
    it('excludes gaps, breaks streaks and resumes without historical scoring',()=>{
        const p=new PredictionPerformance('R_100');
        let state=p.accept(history[99],history,true);
        const hit=tick(100,state.models.ensemble.upcoming!.digits[0]);
        state=p.accept(hit,[...history,hit],true);
        expect(state.metrics.ensemble.streak).toBe(1);
        const gap=tick(103);
        state=p.accept(gap,[...history,hit,gap],true);
        expect(state.skipped).toBe(1);
        expect(state.metrics.ensemble.total).toBe(1);
        expect(state.metrics.ensemble.streak).toBe(0);
        const loading=tick(104);
        state=p.accept(loading,[...history,hit,gap,loading],false);
        expect(state.skipped).toBe(2);
        expect(state.metrics.ensemble.total).toBe(1);
    });
    it('tracks misses and limits chart memory without truncating totals',()=>{
        const p=new PredictionPerformance('R_100');
        let window=[...history];
        let state=p.accept(window[99],window,true);
        for(let i=100;i<230;i++){
            const next=tick(i,Array.from({length:10},(_,d)=>d).find(d=>!state.models.ensemble.upcoming!.digits.includes(d))!);
            window=[...window,next].slice(-100);
            state=p.accept(next,window,true);
        }
        expect(state.metrics.ensemble.total).toBe(130);
        expect(state.metrics.ensemble.missed).toBe(130);
        expect(state.metrics.ensemble.longestMiss).toBe(130);
        expect(state.metrics.ensemble.streak).toBe(-130);
        expect(state.metrics.ensemble.points).toHaveLength(120);
        expect(state.metrics.ensemble.points[0].count).toBe(11);
    });
});
