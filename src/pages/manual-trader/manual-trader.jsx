import React, {useEffect,useRef,useState} from 'react';
import MobileManualReports,{useManualMobile} from './mobile-manual-reports';
import {useManualViewport} from './use-manual-viewport';
import {observer} from 'mobx-react-lite';
import {useStore} from '@/hooks/useStore';
import {isAdminTestActive} from '@/services/admin-test-kit';
import {useManualExecution} from './use-manual-execution';
import ChartWrapper from '../chart/chart-wrapper';
import ManualMarketDigits from './manual-market-digits';
import ContractFamilyPicker from './contract-family-picker';
import {contractFamily} from './contract-families';
import TradeSettingsPanel from './trade-settings-panel';
import ManualReports from './manual-reports';
import {defaultTradeSettings,normalizeSettingsForFamily,actionAvailable,settingsError} from './trade-settings';
import './manual-trader.scss';

const ManualTrader = observer(function ManualTrader() {
    const {client}=useStore();
    const id=client?.loginid||'';
    const simulated=isAdminTestActive();
    return <Workspace key={String(simulated)} client={client} id={id} simulated={simulated}/>;
});
const Workspace=observer(function Workspace({client,id,simulated}) {
    const execution=useManualExecution({client,id,simulated});
    const workspaceRef=useRef(null);
    useManualViewport(workspaceRef);
    const mobile=useManualMobile();
    const [reportsOpen,setReportsOpen]=useState(false);
    useEffect(()=>{if(!mobile)setReportsOpen(false);},[mobile]);
    const [openedAt]=useState(()=>Date.now());
    const [market,setMarket]=useState('R_100');
    const [family,setFamily]=useState('even');
    const [byAccount,setByAccount]=useState({});
    const settings=normalizeSettingsForFamily(byAccount[id] || defaultTradeSettings,family);
    const setSettings=next=>setByAccount(all=>({...all,[id]:typeof next==='function'?next(all[id]||settings):next}));
    const selected=contractFamily(family);
    const invalid=settingsError(settings,family);
    const changeFamily=id=>{setFamily(id);setSettings(previous=>normalizeSettingsForFamily(previous,id));};
    return (
        <main ref={workspaceRef} className="manual-trader" aria-label="Manual Trader">
            <div className="mt-workspace-scroll">
            <section className="mt-panel mt-chart" aria-label="Live market chart">
                <div className="mt-chart__viewport">
                    <ChartWrapper prefix="manual-trader" show_digits_stats={false} market={market} onMarketChange={setMarket}/>
                </div>
                {selected.digits&&<ManualMarketDigits market={market}/>}
            </section>
            <aside className="mt-panel mt-controls" aria-label="Manual trading controls">
                <header className="mt-panel__heading"><strong>Trade setup</strong></header>
                <ContractFamilyPicker value={family} onChange={changeFamily}/>
                <TradeSettingsPanel family={selected} settings={settings} onChange={setSettings} currency={execution.currency||client?.currency}/>
            </aside>
            {!mobile&&<ManualReports execution={execution} simulated={simulated} openedAt={openedAt}/>}
            </div>
            <section className="mt-panel mt-purchase-dock" aria-label="Purchase actions">
                <p className="mt-execution-status" role="status">{execution.reason||execution.status||(execution.mode==='real'?'Real account · Ready':'Demo account · Ready')}</p>
                {execution.reason&&execution.status&&<small className="mt-execution-detail">{execution.status}</small>}
                <div className="mt-actions">
                    {selected.actions.map(action=><button key={action} type="button" disabled={!execution.ready||!!invalid||!actionAvailable(family,action,settings.digit)} title={!actionAvailable(family,action,settings.digit)?'Invalid barrier':execution.reason||invalid||undefined} onClick={()=>execution.buy({market,family,action,settings})}>{action}</button>)}
                </div>
                {mobile&&<button type="button" className="mt-show-reports" aria-haspopup="dialog" aria-expanded={reportsOpen} onClick={()=>setReportsOpen(true)}><span><strong>Show Reports</strong><small>Summary · Transactions · Journal</small></span><span aria-hidden="true">↗</span></button>}
            </section>
            {mobile&&reportsOpen&&<MobileManualReports onClose={()=>setReportsOpen(false)} execution={execution} simulated={simulated} openedAt={openedAt}/>}
        </main>
    );
});
export default ManualTrader;
