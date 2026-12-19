// Presentation-only adapter: use verified archive metrics and the existing account ledger.
const finite=n=>typeof n==='number'&&Number.isFinite(n);
export function performanceSnapshot(session,overall,liveTotals){
    const historical=!session.hasCurrent?overall?.last?.[session.family]:null;
    const totals=historical?.totals||(session.hasCurrent?liveTotals:null);
    const summary=historical?{
        ...historical.totals,
        limit:Number(historical.settings?.limit??historical.settings?.maxTrades),
        cap:historical.settings?.execution==='concurrent'||historical.settings?.bulk?Number(historical.settings?.maxConcurrent??historical.settings?.cap):1,
        execution:historical.settings?.execution||'sequential'
    }:session.summary||{};
    const current=!!totals;
    const settled=totals?.settled??null,purchased=totals?.purchased??null;
    const limit=finite(summary.limit)&&summary.limit>0?summary.limit:null;
    const profit=totals?.profit??null;
    const drawdown=historical?.totals?.drawdown??(session.hasCurrent?overall?.last?.[session.family]?.totals?.drawdown:null)??null;
    const remaining=current&&limit!==null?Math.max(0,limit-purchased):null;
    const progress=current&&limit!==null?Math.max(0,Math.min(100,purchased/limit*100)):null;
    const winRate=settled>0?totals.wins/settled*100:null;
    const all=overall?.totals??null;
    const status=session.status||'Automatic trading is off.';
    const seconds=/temporarily paused.*API cooldown/i.test(status)?status.match(/estimated next window (\d+)s/i)?.[1]:null;
    const countdown=seconds==null?null:String(Math.floor(Number(seconds)/60)).padStart(2,'0')+':'+String(Number(seconds)%60).padStart(2,'0');
    return {historical,current,totals,summary,all,profit,drawdown,remaining,progress,winRate,countdown,status,settled,purchased,limit};
}
