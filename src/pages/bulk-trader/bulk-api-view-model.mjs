import {describeCapacity,capacityStatus} from './bulk-cooldown';

const finite=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
export function apiWindow(used,limit){
    if(!finite(used)||!finite(limit)||limit===0)return {used:null,limit:null,remaining:null,percent:null};
    return {used,limit,remaining:Math.max(0,limit-used),percent:Math.min(100,100*used/limit)};
}
export function bulkApiView(budget,connected,running,waiting,simulated){
    const known=!!budget&&finite(budget.minuteUsed)&&finite(budget.minuteLimit)&&budget.minuteLimit>0&&finite(budget.hourUsed)&&finite(budget.hourLimit)&&budget.hourLimit>0;
    const state=describeCapacity(budget,connected,simulated?2:1);
    const summary=capacityStatus(state,running,waiting,simulated);
    const blocked=waiting==='open'&&running;
    const detail=summary.detail.replace(' Eligible queued work resumes automatically when capacity permits.',' New purchases require a fresh click when capacity returns.').replace(' Waiting for request capacity.',' New purchases require a fresh click when capacity returns.');
    return {known,state,title:!connected?summary.title:!known?'Capacity unavailable':summary.title,
        detail:!connected?summary.detail:!known?'Local request meter unavailable.':detail,
        warning:!connected||!known||!state.ready||blocked,
        countdown:known&&connected&&state.waitMs>0?state.countdown:null,
        minute:apiWindow(budget?.minuteUsed,budget?.minuteLimit),
        hour:apiWindow(budget?.hourUsed,budget?.hourLimit),
        available:known&&connected?state.remaining:null};
}
