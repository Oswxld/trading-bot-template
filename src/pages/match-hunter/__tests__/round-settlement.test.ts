import { auditRound, paperLegs, type LegResult } from '../round-settlement';
import type { Forecast } from '../prediction-engine';
const forecast:Forecast={symbol:'R_100',sourceId:'R_100:100:1',sourceEpoch:100,digits:[1,2,3],scores:Array(10).fill(.1),model:'ensemble'};
const actual={id:'R_100:102:2',epoch:102,digit:2,quote:'123.42'};
const legs:LegResult[]=forecast.digits.map(digit=>({digit,state:'settled',leg:{digit,contractId:String(digit+100),symbol:'R_100',accountId:'demo',priceCents:100,profitCents:digit===2?800:-100,exitEpoch:102,exitSpot:'123.420',status:digit===2?'won':'lost'}}));
describe('three-leg settlement audit',()=>{
    it('sums individual paper contracts',()=>{
        const result=paperLegs([1,2,3],2,100,9);
        expect(result.map(l=>l.profitCents)).toEqual([-100,800,-100]);
        expect(paperLegs([1,2,3],9,100,9).reduce((n,l)=>n+l.profitCents,0)).toBe(-300);
    });
    it('recognizes matching observed tick evidence and counts realized profit',()=>{
        expect(auditRound(forecast,'demo',legs,actual)).toMatchObject({status:'synchronized',completeProfitCents:600,eligibleForRecovery:true});
    });
    it('blocks missing, partial and uncertain purchases',()=>{
        expect(auditRound(forecast,'demo',[...legs.slice(0,2),{digit:3,state:'unconfirmed'}],actual)).toMatchObject({status:'incomplete',completeProfitCents:null,eligibleForRecovery:false});
        expect(auditRound(forecast,'demo',legs,null).status).toBe('unverified');
        expect(auditRound(forecast,'another-account',legs,actual).status).toBe('unverified');
    });
    it('blocks split exits and off-target outcomes even if all three settle',()=>{
        const altered=(epoch:number|null)=>legs.map((r,i)=>r.state==='settled'&&i===0?{...r,leg:{...r.leg,exitEpoch:epoch}}:r);
        expect(auditRound(forecast,'demo',altered(104),actual)).toMatchObject({status:'split-tick',completeProfitCents:600,eligibleForRecovery:false});
        expect(auditRound(forecast,'demo',altered(null),actual).status).toBe('unverified');
        const late=legs.map(r=>r.state==='settled'?{...r,leg:{...r.leg,exitEpoch:104}}:r);
        expect(auditRound(forecast,'demo',late,actual).status).toBe('off-target');
    });
});
