import {useEffect,useRef,useState} from 'react';
import {createCustomPublicFeed} from './public-tick-feed';
import {createCustomAnalysisWindow,emptyCustomAnalysis,CUSTOM_SAMPLE_SIZE} from './market-analysis-model';

const STALL_MS=12000;

// Idle real-market preview owns a read-only socket. Run synchronously closes it
// before creating its execution feed; a failed Run can restart the preview.
export function useCustomMarketPreview(market,enabled) {
    const [view,setView]=useState(null);
    const [generation,setGeneration]=useState(0);
    const cancel=useRef(null);
    useEffect(()=>{
        if(!enabled)return;
        let disposed=false, active=null, retryAt=0, failures=0;
        const publish=(analysis,status,error='')=>{
            if(!disposed)setView({market,...analysis.snapshot(status,error)});
        };
        const detach=()=>{const old=active;active=null;old?.feed.close();};
        const dispose=()=>{disposed=true;clearInterval(timer);detach();};
        const connect=()=>{
            const analysis=createCustomAnalysisWindow();
            const session={analysis,feed:null,lastAt:Date.now(),connecting:true,hasLive:false};
            const feed=createCustomPublicFeed(market,tick=>{
                if(disposed||active!==session)return;
                if(Math.abs(Date.now()-tick.epoch*1000)>10000||!analysis.receive(tick))return;
                session.hasLive=true;session.lastAt=Date.now();failures=0;
                publish(analysis,'Live');
            });
            session.feed=feed;active=session;
            publish(analysis,failures?'Reconnecting':'Connecting');
            const retry=error=>{
                if(disposed||active!==session)return;
                detach();failures++;
                retryAt=Date.now()+Math.min(30000,1500*2**Math.min(failures-1,4));
                publish(analysis,'Reconnecting',error?.message||'Market feed interrupted');
            };
            void feed.start().then(()=>{
                if(disposed||active!==session)return;
                session.connecting=false;
                session.lastAt=Date.now();
                // History is optional display data, never an execution trigger.
                void feed.history(CUSTOM_SAMPLE_SIZE).then(history=>{
                    if(disposed||active!==session)return;
                    analysis.hydrate(history);
                    publish(analysis,session.hasLive?'Live':'Waiting for tick');
                }).catch(()=>{});
            }).catch(retry);
        };
        const watch=()=>{
            if(disposed)return;
            if(active&&!active.connecting&&Date.now()-active.lastAt>STALL_MS){
                const old=active;detach();failures++;retryAt=Date.now()+1500;
                publish(old.analysis,'Reconnecting','Waiting for fresh ticks');
            }
            if(!active&&Date.now()>=retryAt)connect();
        };
        const timer=setInterval(watch,1000);
        cancel.current=dispose;
        watch();
        return ()=>{dispose();if(cancel.current===dispose)cancel.current=null;};
    },[market,enabled,generation]);
    return {
        analysis:view?.market===market&&enabled?view:emptyCustomAnalysis(),
        suspend:()=>cancel.current?.(),
        restart:()=>setGeneration(n=>n+1),
    };
}
