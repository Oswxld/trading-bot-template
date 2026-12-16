import { render, screen } from '@testing-library/react';
import { buildDigitSnapshot } from '../market-observation';
import { DigitCircles } from '../match-hunter';
import type { AnalyzerTick } from '../../../features/digit-analyzer/types/digit-analyzer.types';

const tick = (digit:number,index:number):AnalyzerTick => ({ id:'R_100:1770000000:'+index, epoch:1770000000, quote:'123.4'+digit, digit });
describe('Match Hunter observed digit visualization',()=>{
    it('leaves empty and prediction state honest',()=>{
        expect(buildDigitSnapshot([])).toBeNull();
        const {container}=render(<DigitCircles snapshot={null}/>);
        expect(container.querySelectorAll('.mh-digit')).toHaveLength(10);
        expect(container.querySelector('.mh-pointer')).toBeNull();
        expect(container.querySelector('.predicted')).toBeNull();
    });
    it('uses actual sample size and preserves chronological digits',()=>{
        const result=buildDigitSnapshot([tick(3,1),tick(3,2),tick(0,3),tick(7,4)]);
        expect(result?.frequencies[3]).toBe(50);
        expect(result?.frequencies[0]).toBe(25);
        expect(result?.frequencies[7]).toBe(25);
        expect(result?.actual).toBe(7);
        expect(result?.recent).toEqual([3,3,0,7]);
        expect(result?.predicted).toEqual([]);
    });
    it('moves pointer to the newest actual digit without inventing a prediction',()=>{
        const {container,rerender}=render(<DigitCircles snapshot={buildDigitSnapshot([tick(3,1)])}/>);
        expect(screen.getByLabelText('Digit 3, 100.0 percent, actual').querySelector('.mh-pointer')).not.toBeNull();
        rerender(<DigitCircles snapshot={buildDigitSnapshot([tick(3,1),tick(8,2)])}/>);
        expect(screen.getByLabelText('Digit 8, 50.0 percent, actual').querySelector('.mh-pointer')).not.toBeNull();
        expect(container.querySelectorAll('.mh-pointer')).toHaveLength(1);
        expect(container.querySelector('.predicted,.hit,.miss')).toBeNull();
    });
    it('rejects malformed digit instead of silently biasing frequencies',()=>{
        expect(()=>buildDigitSnapshot([{...tick(3,1),digit:4}])).toThrow();
    });
});
