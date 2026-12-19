import {useCallback} from 'react';
import {api_base} from '@/external/bot-skeleton';
import {isAdminTestActive,isAdminTestTransportReady} from '@/services/admin-test-kit';
import BulkLiveDigits from '../bulk-trader/bulk-live-digits';
import {useBulkMarketAnalysis} from '../bulk-trader/use-bulk-market-analysis';
import {CUSTOM_SAMPLE_SIZE} from './market-analysis-model';
import './custom-live-market.scss';

let nextId=700000000+Math.floor(Math.random()*1000000);
const nextPreviewId=()=>++nextId;
function MarketPanel({marketName,mobile,simulated,analysis}) {
    return <section className="ct-market-panel ct-clay-card" aria-label="Custom Trader live market digits">
        <header className="ct-market-panel__header">
            <div><h2>Live Digit Analysis</h2><small>{marketName} · {analysis.sampleCount} of {CUSTOM_SAMPLE_SIZE} ticks</small></div>
            <div className="ct-market-panel__quote"><strong>{analysis.currentPrice}</strong>
                <span data-live={analysis.status==='Live'}>{analysis.status}</span></div>
        </header>
        <BulkLiveDigits analysis={analysis} compact={mobile}/>
        {analysis.error&&<small className="ct-market-panel__error" role="status">{analysis.error}</small>}
    </section>;
}
function SimulatedPreview({market,accountId,...props}) {
    const getApi=useCallback(()=>isAdminTestActive()&&isAdminTestTransportReady(api_base)&&api_base.account_id===accountId?api_base.api:null,[accountId]);
    const analysis=useBulkMarketAnalysis({getApi,nextId:nextPreviewId,market,size:CUSTOM_SAMPLE_SIZE,accountId});
    return <MarketPanel {...props} simulated analysis={analysis}/>;
}
export default function CustomLiveMarket({running,simulated,market,accountId,...props}) {
    // Never open a genuine public-data socket in Admin Test Kit.
    // The idle simulation viewer unsubscribes on handoff; the run's own
    // verified simulator feed supplies the display thereafter.
    return simulated&&!running?<SimulatedPreview {...props} market={market} accountId={accountId}/>:<MarketPanel {...props} simulated={simulated}/>;
}
