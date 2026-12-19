import {digitCircleModels,formatFrequency} from './bulk-live-digits-model.mjs';
const rankLabels={top:'Most frequent',second:'Second most frequent',third:'Third most frequent',least:'Least frequent'};
export default function BulkLiveDigits({analysis,compact=false,circlesOnly=false}){
    const {sampleCount,recent,lastDigit,status}=analysis;
    const cells=digitCircleModels(analysis);
    const stats=[['Even',analysis.even,'mint'],['Odd',analysis.odd,'mint'],['0–4',analysis.low,'lavender'],['5–9',analysis.high,'lavender']];
    const extra=<>
        <div className='bt-live-digits__legend' aria-label='Historical ranking legend'>
            {Object.entries(rankLabels).map(([rank,label])=><span key={rank} data-rank={rank}><i aria-hidden='true'/>{label}</span>)}
        </div>
        <div className='bt-live-digits__recent-row'>
            <span>Recent digits</span>
            <div className='bt-live-digits__recent' aria-label='Recent observed market digits, newest first in reading order'>
                {recent.length?[...recent].reverse().map((digit,index)=><span key={index} data-latest={index===0} aria-label={(index===0?'Last observed digit ':'Digit ')+digit}>{digit}</span>):<small>Awaiting ticks</small>}
            </div>
        </div>
        <dl className='bt-live-digits__stats'>{stats.map(([label,count,tone])=><div key={label} data-tone={tone}><dt>{label}</dt><dd>{formatFrequency(count,sampleCount)}</dd></div>)}</dl>
        <p className='bt-live-digits__note'>Historical frequencies · Not predictions of future outcomes.{status!=='Live'&&lastDigit!=null?' · Last observed tick shown.':''}</p>
    </>;
    return <div className='bt-live-digits'>
        <div className='bt-live-digits__grid' aria-label='Historical last digit frequencies'>
            {cells.map(c=><div className='bt-live-digit-cell' key={c.digit} data-latest={c.latest}>
                <span className='bt-live-tick-arrow' aria-hidden='true'>{c.latest&&<svg viewBox='0 0 20 14' focusable='false'><path d='M1 1h18L10 13Z' fill='currentColor'/></svg>}</span>
                <div className='bt-live-digit' data-rank={c.rank||'neutral'} role='img'
                    aria-label={'Digit '+c.digit+', '+c.frequency+(c.rank?', '+rankLabels[c.rank]:'')+(c.latest?', '+(c.live?'latest live tick':'last observed tick'):'')}
                    title={c.count+' of '+sampleCount+' ticks'+(c.rank?' · '+rankLabels[c.rank]:'')}>
                    <svg className='bt-live-digit-ring' viewBox='0 0 100 100' aria-hidden='true' focusable='false'>
                        <circle className='bt-live-digit-track' cx='50' cy='50' r='42' fill='none' strokeWidth='6'/>
                        {c.percent!==null&&c.percent>0&&<circle className='bt-live-digit-arc' cx='50' cy='50' r='42' fill='none' strokeWidth='6' pathLength='100'
                            strokeDasharray={c.percent+' 100'} strokeLinecap='round' transform='rotate(-90 50 50)'/>}
                    </svg>
                    <div className='bt-live-digit-value'><b>{c.digit}</b><small>{c.frequency}</small></div>
                </div>
            </div>)}
        </div>
        {circlesOnly?null:compact?<details className='bt-live-digits-more'><summary>Analysis details · Recent ticks &amp; frequencies</summary><div className='bt-live-digits-extra'>{extra}</div></details>:extra}
    </div>;
}
