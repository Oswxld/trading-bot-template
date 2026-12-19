import { realizedPayoutForRecord } from './bulk-contract-monitor';
const number=value=>value===null||value===undefined||value===''?null:Number.isFinite(Number(value))?Number(value):null;
const labels={DIGITMATCH:'Matches',DIGITDIFF:'Differs',DIGITOVER:'Over',DIGITUNDER:'Under',DIGITEVEN:'Even',DIGITODD:'Odd'};
export function analysisTransaction(row){
    const type=String(row.contractType||'Unknown contract');
    const base=labels[type.toUpperCase()]||type;
    const digit=number(row.prediction);
    const contract=/^(Matches|Differs|Over|Under)$/i.test(base)&&digit!==null&&Number.isInteger(digit)&&digit>=0&&digit<=9?base+' '+digit:base;
    const stake=row.contractId?number(row.price):null;
    const payout=row.contractId?realizedPayoutForRecord(row):null;
    return {...row,contract,stake:stake!==null&&stake>=0?stake:null,realizedPayout:payout,settledProfit:payout!==null?number(row.profit):null};
}
export function journalTone(message){
    const s=String(message||'');
    if(/unconfirmed|reconcil|cooldown|insufficient|waiting|paused|risk|limit reached/i.test(s))return 'warning';
    if(/error|failed|rejected|blocked|\bLOST\b/i.test(s))return 'negative';
    if(/\bWON\b|confirmed purchase|run started|session started/i.test(s))return 'positive';
    return 'neutral';
}
export const safeAnalysisCsv=value=>{const s=String(value??'');return '"'+(/^[=+@\-\t\r\n]/.test(s)?"'":'')+s.replace(/"/g,'""')+'"';};
export function analysisCsv(records,custom=false){
    const advanced=!custom&&records.some(r=>r.analysisPhase==='normal'||r.analysisPhase==='recovery');
    const rows=records.map(record=>{const r=analysisTransaction(record);const d=new Date(r.timestamp);return [r.timestamp&&Number.isFinite(d.getTime())?d.toISOString():'',r.contractId,r.symbolName||r.symbol,r.contract,r.entrySpot,r.exitSpot,r.stake,r.realizedPayout,r.settledProfit,r.status,r.reason,...(custom?[r.recovering===true?'Recovery':r.recovering===false?'Normal':'Not recorded']:[]),...(advanced?[r.analysisPhase??'Not recorded',r.recoveryCycle,r.recoveryAttempt,r.recoveryStrategy,r.sizingMethod,r.requestedStake]:[])];});
    return [['Timestamp UTC','Reference','Market','Contract','Entry spot','Exit spot','Confirmed stake','Realised payout','Settled P/L','Status','Reason',...(custom?['Trade mode']:[]),...(advanced?['Analysis phase','Recovery cycle','Recovery attempt','Recovery strategy','Stake sizing method','Requested stake']:[])],...rows].map(row=>row.map(safeAnalysisCsv).join(',')).join('\r\n');
}
