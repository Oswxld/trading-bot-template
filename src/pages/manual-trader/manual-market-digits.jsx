import {useCallback} from 'react';
import {observer} from 'mobx-react-lite';
import {useStore} from '@/hooks/useStore';
import {api_base} from '@/external/bot-skeleton';
import {isAdminTestActive,isAdminTestTransportReady} from '@/services/admin-test-kit';
import BulkLiveDigits from '../bulk-trader/bulk-live-digits';
import {useBulkMarketAnalysis} from '../bulk-trader/use-bulk-market-analysis';
import {useCustomMarketPreview} from '../custom-trader/use-custom-market-preview';
import {CUSTOM_SAMPLE_SIZE} from '../custom-trader/market-analysis-model';

let requestId=810000000+Math.floor(Math.random()*1000000);
const nextId=()=>++requestId;
function DigitPanel({analysis,simulated}){
    return <div className="mt-digit-slot" aria-label="Live digit circles">
        <div className="mt-digit-caption"><span>{analysis.sampleCount} / {CUSTOM_SAMPLE_SIZE} ticks · Historical frequencies</span><span role="status">{analysis.status}</span></div>
        <BulkLiveDigits analysis={analysis} circlesOnly/>
        {analysis.error&&<small role="status">{analysis.error}</small>}
    </div>;
}
function PublicDigits({market}){
    const {analysis}=useCustomMarketPreview(market,true);
    return <DigitPanel analysis={analysis}/>;
}
function SimulatedDigits({market,accountId}){
    const getApi=useCallback(()=>isAdminTestActive()&&isAdminTestTransportReady(api_base)&&api_base.account_id===accountId?api_base.api:null,[accountId]);
    const analysis=useBulkMarketAnalysis({getApi,nextId,market,size:CUSTOM_SAMPLE_SIZE,accountId});
    return <DigitPanel analysis={analysis} simulated/>;
}
export default observer(function ManualMarketDigits({market}){
    const {client}=useStore();
    return isAdminTestActive()?<SimulatedDigits market={market} accountId={client?.loginid||''}/>:<PublicDigits market={market}/>;
});
