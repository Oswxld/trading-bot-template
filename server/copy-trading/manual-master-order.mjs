// Private bridge for the Manual Trader's direct digit order shape.
// Invoked by the guarded demo endpoint; no browser fallback or live follower dispatch.
import {createMasterOrderClaim} from './master-order-claim.mjs';
import {executeServerMasterDemoOrder} from './server-master-demo-transport.mjs';
import {normalizeManualMasterOrder} from './direct-master-order-input.mjs';
export {normalizeManualMasterOrder};
export async function executeManualMasterOrder(input,deps={}){
 const order=normalizeManualMasterOrder(input);
 const claimMasterOrder=createMasterOrderClaim({env:deps.env,query:deps.query});
 return executeServerMasterDemoOrder(order,{...deps,claimMasterOrder});
}
