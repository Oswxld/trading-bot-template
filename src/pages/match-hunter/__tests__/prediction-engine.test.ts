import { forecastNext, rankDigits, PredictionEngine } from '../prediction-engine';
import type { AnalyzerTick } from '../../../features/digit-analyzer/types/digit-analyzer.types';

const tick=(i:number,digit=i%10,epoch=1770000000+i*2):AnalyzerTick=>({id:'R_100:'+epoch+':'+(i+1),epoch,digit,quote:'123.4'+digit});
const history=Array.from({length:100},(_,i)=>tick(i));
describe('Match Hunter experimental ranking',()=>{
    it('requires a warm sample',()=>expect(forecastNext('R_100',history.slice(0,99),'ensemble')).toBeNull());
    it.each(['ensemble','frequency','mean'] as const)('returns three distinct frozen candidates and normalized scores for %s',model=>{
        const result=forecastNext('R_100',history,model)!;
        expect(new Set(result.digits).size).toBe(3);
        expect(result.digits.every(d=>d>=0&&d<=9)).toBe(true);
        expect(rankDigits(history,model).reduce((a,b)=>a+b,0)).toBeCloseTo(1);
        expect(Object.isFrozen(result.digits)).toBe(true);
    });
    it('evaluates the prior prediction before calculating the next one',()=>{
        const engine=new PredictionEngine('R_100','ensemble');
        const first=engine.accept(history[99],history,true);
        expect(first.evaluated).toBeNull();
        const actual=tick(100,first.upcoming!.digits[0]);
        const next=engine.accept(actual,[...history,actual],true);
        expect(next.evaluated?.forecast).toBe(first.upcoming);
        expect(next.evaluated?.hit).toBe(true);
        expect(next.upcoming?.sourceId).toBe(actual.id);
        expect(engine.accept(actual,[...history,actual],true)).toBe(next);
    });
    it('does not evaluate a gap, same-second observation or history reload',()=>{
        const engine=new PredictionEngine('R_100','frequency');
        engine.accept(history[99],history,true);
        const gap=tick(102,4);
        expect(engine.accept(gap,[...history,gap],true).evaluated).toBeNull();
        const ambiguous=tick(103,5,gap.epoch);
        expect(engine.accept(ambiguous,[...history,gap,ambiguous],true).evaluated).toBeNull();
        expect(engine.accept(tick(104),[...history,tick(104)],false).upcoming).toBeNull();
        expect(engine.accept(tick(105),[...history,tick(105)],true).evaluated).toBeNull();
    });
});
