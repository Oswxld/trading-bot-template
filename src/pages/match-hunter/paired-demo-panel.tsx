import {useState} from 'react';
import {comparePaired,parsePairedReport,type PairedReport} from './paired-demo-report';

export function PairedDemoPanel(){
 const [a,setA]=useState<PairedReport|null>(null),[b,setB]=useState<PairedReport|null>(null);
 const [error,setError]=useState('');
 const load=async(file:File|undefined,engine:'A'|'B')=>{
  if(!file)return;
  const setter=engine==='A'?setA:setB;setter(null);setError('');
  try{if(file.size>500000)throw Error('Report too large');setter(parsePairedReport(await file.text(),engine));}
  catch(e){setError(e instanceof Error?e.message:'Unable to read report');}
 };
 let result:ReturnType<typeof comparePaired>|null=null,comparisonError='';
 if(a&&b){try{result=comparePaired(a,b);}catch(e){comparisonError=e instanceof Error?e.message:'Incompatible reports';}}
 return <details className='mh-card mh-setting-card'>
  <summary className='mh-setting-header'><span className='mh-setting-caption'><strong>Paired Demo report comparison</strong><small>Independent sessions · matched public ticks</small></span></summary>
  <div className='mh-fields'>
   <p>Use two separate browser profiles with different Demo accounts. Select the same market, model and sample size, start the fixed-stake A and B tests around the same time, then export each paired report. Import both files below. No credentials or contract IDs are included in these exports.</p>
   <label className='mh-field'><span>Engine A report {a?'· loaded':''}</span><input type='file' accept='.json,application/json' onChange={e=>void load(e.target.files?.[0],'A')}/></label>
   <label className='mh-field'><span>Engine B report {b?'· loaded':''}</span><input type='file' accept='.json,application/json' onChange={e=>void load(e.target.files?.[0],'B')}/></label>
   {(error||comparisonError)&&<p role='alert'>{error||comparisonError}</p>}
   {result&&<>
    <p role='status'>{result.partial?'Partial reports · ':''}{result.matched} matching eligible predictions out of {result.overlapping} overlapping source timestamps. {result.matched===0?'No comparable opportunities.':''}</p>
    <div className='mh-metrics'>{[
     ['Matched predictions',result.matched],['Both attempted',result.both],['A only',result.onlyA],['B only',result.onlyB],['Neither',result.neither],
     ['A · acknowledged purchases',result.aPurchases],['B · acknowledged purchases',result.bPurchases],['A · confirmed settlements',result.aConfirmed],['B · confirmed settlements',result.bConfirmed],
     ['Shared observed prediction hits',result.knownHits],['A · missed hits',result.missedA],['B · missed hits',result.missedB],
     ['Unknown target outcomes',result.unknownTargets],['Conflicting target feeds',result.divergentTargets],['Ambiguous source ticks',result.ambiguousSource],['Different source quotes',result.differentSource],['Different forecasts',result.differentForecast]
    ].map(([label,value])=><div className='mh-metric' key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
    <p>Missed hits are observed prediction outcomes, not hypothetical realized profits. Attempting a round does not guarantee that all three contracts were purchased or settled on its target tick.</p>
    <div className='mh-paper-history'>{result.rows.slice(-10).reverse().map(r=><p key={r.sourceEpoch}>{r.sourceEpoch} · A {r.aStatus} ({r.aPurchases}) · B {r.bStatus} ({r.bPurchases}) · target {r.target}</p>)}</div>
   </>}
  </div>
 </details>;
}
