import {comparePaired,parsePairedReport,type PairedRow,type PairedReport} from '../paired-demo-report';
const row=(sourceEpoch:number,attempted:boolean,extra:Partial<PairedRow>={}):PairedRow=>({sourceEpoch,sourceQuote:'1000.01',targetEpoch:sourceEpoch+2,targetQuote:'1000.02',digits:[1,2,3],attempted,observedDigit:2,ambiguous:false,status:attempted?'attempted':'busy-settlement',purchases:attempted?3:0,confirmed:attempted?3:0,profitCents:attempted?210:null,audit:attempted?'synchronized':'',...extra});
const report=(engine:'A'|'B',rows:PairedRow[]):PairedReport=>({schema:'match-hunter-paired-v1',engine,symbol:'R_100',model:'ensemble',sampleSize:1000,stakeCents:35,complete:true,rows});
describe('paired independent Demo report comparison',()=>{
 it('compares only matching opportunities and counts actual purchases independently of attempts',()=>{
  const a=report('A',[row(100,true),row(102,false),row(104,true),row(106,false),row(108,false),row(110,true)]);
  const b=report('B',[row(100,true),row(102,true),row(104,false),row(106,false),row(108,true,{sourceQuote:'1000.09'}),row(112,true)]);
  const c=comparePaired(a,b);
  expect(c).toMatchObject({overlapping:5,matched:4,both:1,onlyA:1,onlyB:1,neither:1,knownHits:4,missedA:2,missedB:2,aPurchases:6,bPurchases:6,differentSource:1});
 });
 it('excludes ambiguous source epochs, divergent predictions and mismatched target outcomes',()=>{
  const a=report('A',[row(100,true),row(100,true),row(102,true),row(104,false)]);
  const b=report('B',[row(100,true),row(102,true,{digits:[4,5,6]}),row(104,true,{targetQuote:'1000.09',observedDigit:9})]);
  expect(comparePaired(a,b)).toMatchObject({ambiguousSource:1,differentForecast:1,matched:1,unknownTargets:1,divergentTargets:1,knownHits:0});
 });
 it('validates file schemas and rejects incompatible comparison settings',()=>{
  const a=report('A',[row(100,true)]),b=report('B',[row(100,true)]);
  expect(parsePairedReport(JSON.stringify(a),'A')).toEqual(a);
  expect(()=>parsePairedReport(JSON.stringify(a),'B')).toThrow();
  expect(()=>parsePairedReport(JSON.stringify(report('A',[row(100,false,{purchases:3})])),'A')).toThrow();
  expect(()=>comparePaired(a,{...b,sampleSize:500})).toThrow();
  expect(comparePaired(a,{...b,complete:false}).partial).toBe(true);
 });
});
