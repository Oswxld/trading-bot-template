import { tradingRoute } from '../copy-trading/broadcast-session.mjs';
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {api_base} from '@/external/bot-skeleton';
import {DerivWSAccountsService} from '@/services/derivws-accounts.service';
import {OAuthTokenExchangeService} from '@/services/oauth-token-exchange.service';
import {isAdminTestActive,isAdminTestSessionReady,isAdminTestTransportReady} from '@/services/admin-test-kit';
import {identifyBulkAccount} from '../bulk-trader/bulk-account-safety';
import {hasActiveBulkRun} from '../bulk-trader/bulk-request-safety';
import {executeManualTrade} from './manual-purchase';
import {requiresManualMasterRoute,resolveManualPurchaseRoute} from './manual-master-transport.mjs';
import {hasUnresolvedManualTrade,readManualRecords,writeManualRecord,clearManualRecords} from './manual-records';

const storageFailure='Trade history storage unavailable. Check the account statement before trading.';
function load(id,simulated){
    try{return {records:readManualRecords(localStorage,id,simulated),error:''};}
    catch{return {records:[],error:storageFailure};}
}
function activeIdentity(id,simulated,api,socket,currency){
    try{return Boolean(id&&currency&&localStorage.getItem('active_loginid')===id&&api_base.api===api&&api?.connection===socket&&socket?.readyState===1&&api_base.account_id===id&&api_base.account_info?.loginid===id&&api_base.account_info?.currency===currency&&api_base.is_authorized&&!api_base.is_running&&isAdminTestActive()===simulated&&(!simulated||(isAdminTestTransportReady(api_base)&&isAdminTestSessionReady(api_base))));}
    catch{return false;}
}
// Keep the chart mounted. Replace account-specific reports before paint.
export function useManualExecution({id,simulated,client}){
    const [history,setHistory]=useState(()=>load(id,simulated));
    const [status,setStatus]=useState('');
    const [journal,setJournal]=useState([]);
    const [busy,setBusy]=useState(false);
    const [accounts,setAccounts]=useState(null);
    const [,refresh]=useState(0);
    const mounted=useRef(true),pending=useRef(false),storageBlocked=useRef(false);
    useLayoutEffect(()=>{
        setHistory(load(id,simulated));
        setStatus('');
        setJournal([]);
        setAccounts(null);
        storageBlocked.current=false;
    },[id,simulated]);
    useEffect(()=>{
        mounted.current=true;
        const tick=()=>{if(!pending.current)setHistory(load(id,simulated));refresh(n=>n+1);};
        const timer=setInterval(tick,1000);
        window.addEventListener('storage',tick);
        return()=>{mounted.current=false;clearInterval(timer);window.removeEventListener('storage',tick);};
    },[id,simulated]);
    const api=api_base.api,socket=api?.connection,live=api_base.account_info;
    const currency=live?.loginid===id?live?.currency:undefined;
    const authorized=activeIdentity(id,simulated,api,socket,currency);
    let account=null;
    try{account=(accounts||DerivWSAccountsService.getStoredAccounts())?.find(a=>a.account_id===id);}
    catch{/* fail closed without account information */}
    const mode=identifyBulkAccount(account,id,{liveAccount:live,socketAuthorized:authorized,clientAccount:client?.accounts?.[id]});
    useEffect(()=>{
        if(simulated||!id||mode!=='unavailable'||!client?.is_logged_in)return;
        const token=OAuthTokenExchangeService.getAccessToken();
        if(!token)return;
        let cancelled=false;
        DerivWSAccountsService.fetchAccountsList(token).then(items=>{if(!cancelled&&Array.isArray(items))setAccounts(items);}).catch(()=>{});
        return()=>{cancelled=true;};
    },[id,mode,simulated,client?.is_logged_in]);
    const reason=history.error|| (storageBlocked.current?storageFailure:!authorized?'Connect the selected Deriv account.':mode==='unavailable'?'Account type could not be verified.':account?.currency&&account.currency!==currency?'Account currency mismatch.':busy?'Waiting for contract confirmation / settlement…':hasUnresolvedManualTrade(history.records)?'Outstanding trade: check your Deriv account statement.':hasActiveBulkRun(id)?'Another trader is running on this account.':'');
    const log=message=>{if(mounted.current){setStatus(message);setJournal(previous=>[{timestamp:Date.now(),message},...previous].slice(0,300));}};
    const buy=async order=>{
        if(pending.current||reason||!mounted.current)return;
        pending.current=true;setBusy(true);
        try{
            // Re-read just before purchase so navigating/remounting cannot bypass
            // an unresolved record. The shared engine takes the account lock.
            const rows=readManualRecords(localStorage,id,simulated);
            if(hasUnresolvedManualTrade(rows))throw Error('Outstanding trade: check your Deriv account statement.');
            const routing=tradingRoute('manual', id,mode,()=>OAuthTokenExchangeService.getAccessToken(),simulated);
            const routeRequired=requiresManualMasterRoute({...routing,simulated,mode});
            const resolvePurchaseRoute=routeRequired?({canSend})=>resolveManualPurchaseRoute({accountId:id,mode,broadcast:routing.broadcast,canSend,getSessionToken:()=>OAuthTokenExchangeService.getAccessToken()}):undefined;
            const result=await executeManualTrade({...order,api,accountId:id,currency,simulated,records:rows,localId:globalThis.crypto.randomUUID(),
                identitySafe:()=>activeIdentity(id,simulated,api,socket,currency),
                canPurchase:()=>mounted.current,
                resolvePurchaseRoute,
                save:row=>{
                    try{const records=writeManualRecord(localStorage,id,simulated,row);if(mounted.current)setHistory({records,error:''});}
                    catch(error){storageBlocked.current=true;throw error;}
                },
                onEvent:log,onThrottle:ms=>log('API cooldown · ~'+Math.ceil(ms/1000)+'s · order not queued'),
            });
            if(result?.reason)log(result.reason);
        }catch(error){log(error?.message||'Purchase could not be completed.');}
        finally{pending.current=false;if(mounted.current){setBusy(false);setHistory(load(id,simulated));}}
    };
    const canReset=Boolean(id&&!busy&&!history.error&&!storageBlocked.current&&!hasUnresolvedManualTrade(history.records)&&!hasActiveBulkRun(id)&&(history.records.length||journal.length));
    const reset=()=>{
        if(!canReset||pending.current||hasActiveBulkRun(id))return;
        try{clearManualRecords(localStorage,id,simulated);setHistory({records:[],error:''});setJournal([]);setStatus('');}
        catch(error){log(error?.message||'Reports could not be reset.');}
    };
    return {records:history.records,journal,busy,reason,status,currency,mode,ready:!reason,buy,canReset,reset};
}
