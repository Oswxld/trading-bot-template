// A configured duration includes setup and pauses. It gates new requests, not settlement.
export function sessionDeadline(minutes,startedAt){
    if(minutes===''||minutes==null)return Infinity;
    const n=Number(minutes);
    return Number.isFinite(n)&&n>=1/60&&n<=35791?startedAt+n*60000:startedAt;
}
export const sessionTimeReached=(deadline,now)=>now>=deadline;
