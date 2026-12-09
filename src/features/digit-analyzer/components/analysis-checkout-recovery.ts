// Store only the transaction UUID, scoped to the current account and site.
// No credentials, phone numbers or quote tokens are persisted.
import {validPaymentId} from './analysis-live-checkout-types';
const key=(account:string)=>'analysis-checkout-attempt-v1:'+encodeURIComponent(account);
export function getCheckoutAttempt(account:string):string|null {
    try{const id=localStorage.getItem(key(account));return validPaymentId(id)?id:null;}catch{return null;}
}
export function saveCheckoutAttempt(account:string,id:string):boolean {
    try{
        if(!validPaymentId(id))return false;
        const existing=getCheckoutAttempt(account);
        if(existing&&existing!==id)return false;
        localStorage.setItem(key(account),id);
        return getCheckoutAttempt(account)===id;
    }catch{return false;}
}
export function clearCheckoutAttempt(account:string,id:string):void {
    try{if(getCheckoutAttempt(account)===id)localStorage.removeItem(key(account));}catch{/* no access grant */}
}
