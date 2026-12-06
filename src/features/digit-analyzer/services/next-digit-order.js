import { requestBulkApi } from '@/pages/bulk-trader/bulk-api-request';
import { isVerifiedSettlement } from '@/pages/bulk-trader/bulk-contract-monitor';
import { classifyBulkFailure } from '@/pages/bulk-trader/bulk-request-safety';
import { nextDigitTypes, chooseNextDigitQuote, nextDigitLabel } from './next-digit-contract-choice';

let nextId = 80000000 + Math.floor(Math.random() * 1000000);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const errorMessage = error => error?.message || error?.error?.message || 'Deriv rejected the request.';

/** Send through the existing, authenticated, rate-budgeted Options socket. */
export const nextDigitRequest = (api, payload, canSend, timeout = 15000) =>
    requestBulkApi({ api, payload, canSend, timeout, reqId: ++nextId });

/** Verify contract availability and a broker-reported account balance. */
export const preflightNextDigitAccount = async ({
    api, symbol, accountId, currency, stake, maxTrades, canSend, contractMode = 'matches',
}) => {
    const required = nextDigitTypes(contractMode);
    if (!required.length) throw new Error('Invalid next-digit contract mode.');
    const contracts = await nextDigitRequest(api, { contracts_for: symbol }, canSend);
    if (!Array.isArray(contracts?.contracts_for?.available) ||
        !required.every(type => contracts.contracts_for.available.some(item => item.contract_type === type))) {
        throw new Error('Deriv does not offer all selected next-digit contracts on this market (' + required.map(nextDigitLabel).join(' / ') + ').');
    }
    const reply = await nextDigitRequest(api, { balance: 1 }, canSend);
    const balance = reply?.balance;
    const reportedId = balance?.loginid || balance?.account_id;
    // The authenticated Options socket is already bound to the selected
    // account. Some Deriv balance replies omit loginid; reject conflicting
    // identities, but do not require an optional field the broker may omit.
    if (!canSend() || !balance || (reportedId && String(reportedId) !== String(accountId)) ||
        balance.currency !== currency || !Number.isFinite(Number(balance.balance)) ||
        Number(balance.balance) < stake) {
        throw new Error('Broker balance, account or currency could not be verified, or insufficient funds for the first stake.');
    }
    return Number(balance.balance);
};

const quoteNextDigitCandidate = async ({api,symbol,currency,stake,canBuy,request},candidate) => {
    if (!canBuy()) {
        const stale = new Error('Signal or account changed before proposal. No buy sent.');
        stale.staleSignal = true;
        throw stale;
    }
    const response = await request(api, {
        proposal: 1, amount: stake, basis: 'stake',
        contract_type: candidate.contractType, currency, duration: 1,
        duration_unit: 't', underlying_symbol: symbol, barrier: String(candidate.digit),
    }, canBuy);
    const proposal = response?.proposal, ask = Number(proposal?.ask_price);
    if (!proposal?.id || !Number.isFinite(ask) || ask <= 0 || ask > stake + 1e-9) {
        throw new Error('Deriv returned no valid or appropriately priced ' + nextDigitLabel(candidate.contractType) + ' proposal.');
    }
    return {...candidate,id:String(proposal.id),ask,payout:Number(proposal.payout),quotedAt:Date.now(),symbol,currency,stake};
};

/**
 * Prepare individual broker quotes ahead of the dispatch tick. No purchase
 * is sent here. Duplicate proposal IDs are not reused within a batch.
 */
export async function prepareNextDigitBatchQuotes({api,symbol,currency,stake,candidate,count,canBuy,request=nextDigitRequest}){
    if(!/^[A-Za-z0-9_]{2,30}$/.test(symbol)||!currency||!Number.isFinite(stake)||stake<=0||
       !Number.isInteger(count)||count<1||count>2000||typeof canBuy!=='function'||
       !candidate||!['DIGITMATCH','DIGITDIFF'].includes(candidate.contractType)||
       !Number.isInteger(candidate.digit)||candidate.digit<0||candidate.digit>9)throw Error('Invalid batch quote preparation.');
    const results=await Promise.allSettled(Array.from({length:count},()=>quoteNextDigitCandidate({api,symbol,currency,stake,canBuy,request},candidate)));
    if(!canBuy())throw Object.assign(Error('Batch preparation expired or stopped before any purchase.'),{staleSignal:true});
    const quotes=[];
    const seen=new Set();
    for(const result of results){
        if(result.status==='rejected'){
            const error=result.reason;
            if(error?.staleSignal||error?.overUnderCooldown)continue;
            throw error;
        }
        const q=result.value;
        if(seen.has(q.id))continue;
        seen.add(q.id);quotes.push(q);
    }
    return quotes;
}

export function isPreparedNextDigitQuote(q,{symbol,currency,stake,contractType,digit},now=Date.now()){
    return !!q?.id&&q.symbol===symbol&&q.currency===currency&&q.stake===stake&&
        q.contractType===contractType&&q.digit===digit&&Number.isFinite(q.ask)&&q.ask>0&&q.ask<=stake+1e-9&&
        Number.isFinite(q.quotedAt)&&now-q.quotedAt>=0&&now-q.quotedAt<=4000;
}

/** Quote-only Auto selection for a whole batch. No buy is submitted here.
 * Each order worker must obtain its own fresh, stake-bounded proposal.
 */
export async function selectNextDigitBatchCandidate({api,symbol,currency,stake,candidates,canBuy,request=nextDigitRequest}){
    if (!/^[A-Za-z0-9_]{2,30}$/.test(symbol) || !currency || !Number.isFinite(stake) || stake<=0 ||
        typeof canBuy!=='function' || !Array.isArray(candidates) || candidates.length!==2 ||
        new Set(candidates.map(c=>c?.contractType)).size!==2 ||
        candidates.some(c=>!c || !['DIGITMATCH','DIGITDIFF'].includes(c.contractType) ||
            !Number.isInteger(c.digit) || c.digit<0 || c.digit>9 || !Number.isFinite(c.p) || c.p<0 || c.p>1)) {
        throw Error('Invalid automatic batch selection parameters.');
    }
    const selected=chooseNextDigitQuote(await Promise.all(candidates.map(candidate=>quoteNextDigitCandidate({api,symbol,currency,stake,canBuy,request},candidate))));
    if(!canBuy())throw Object.assign(Error('Batch signal changed before dispatch.'),{staleSignal:true});
    if(!selected)throw Error('Both fresh payouts are required for automatic batch selection.');
    return {contractType:selected.contractType,digit:selected.digit,p:selected.p,roi:selected.roi};
}

/**
 * One proposal per candidate (two in Auto), and at most one buy per worker. A missing buy reply
 * is UNCONFIRMED, never retried. Settlement is only derived from the broker's
 * verified contract status and profit; no simulated/random outcomes.
 *
 * canBuy checks selected account, symbol, live socket and Start/Stop.
 * canObserve permits a stopped run to reconcile an already-purchased contract.
 */
export const placeNextDigitMatch = async ({
    api, symbol, accountId, currency, digit, stake, canBuy, canObserve,
    contractType = 'DIGITMATCH', candidates = null, request = nextDigitRequest, preparedQuote = null,
    beforeBuy = /** @type {(details: {price:number,proposalId:string}) => void} */ (() => {}),
    onSelected = /** @type {(details: {contractType: string, digit: number, p?: number, roi?: number}) => void} */ (() => {}),
    onBought = /** @type {(details: {contractId: string, price: number, symbol: string, digit: number, accountId: string}) => void} */ (() => {}),
    onProposal = /** @type {(details: {price: number, proposalId: string}) => void} */ (() => {}),
}) => {
    if (!/^[A-Za-z0-9_]{2,30}$/.test(symbol) ||
        !['DIGITMATCH','DIGITDIFF'].includes(contractType) ||
        !Number.isInteger(digit) || digit < 0 || digit > 9 ||
        !Number.isFinite(stake) || stake <= 0 || !accountId || !currency ||
        typeof canBuy !== 'function' || typeof canObserve !== 'function') {
        throw new Error('Trading stopped or invalid next-digit order parameters.');
    }

    if(!canBuy())throw Object.assign(Error('Trading stopped before dispatch.'),{staleSignal:true});
    const automatic = candidates !== null;
    if (automatic && (!Array.isArray(candidates) || candidates.length !== 2 ||
        new Set(candidates.map(c => c?.contractType)).size !== 2 ||
        candidates.some(c => !c || !['DIGITMATCH','DIGITDIFF'].includes(c.contractType) ||
            !Number.isInteger(c.digit) || c.digit < 0 || c.digit > 9 ||
            !Number.isFinite(c.p) || c.p < 0 || c.p > 1))) {
        throw new Error('Invalid automatic next-digit candidates.');
    }
    const quote = candidate => quoteNextDigitCandidate({api,symbol,currency,stake,canBuy,request},candidate);
    // Both quotes use the same existing shared rate-budget gate. A missing
    // quote or expired signal cannot trigger a fallback purchase.
    if(preparedQuote&&(automatic||!isPreparedNextDigitQuote(preparedQuote,{symbol,currency,stake,contractType,digit})))throw Object.assign(Error('Prepared quote expired or mismatched; no buy sent.'),{staleSignal:true});
    const selected = preparedQuote || (automatic
        ? chooseNextDigitQuote(await Promise.all(candidates.map(quote)))
        : await quote({contractType,digit}));
    if (!selected) throw new Error('Both fresh payouts are required for automatic Matches / Differs selection.');
    const { id: proposalId, ask } = selected;
    const freshBuy=()=>canBuy()&&Date.now()-selected.quotedAt<=4000;
    digit = selected.digit;
    contractType = selected.contractType;
    if (!freshBuy()) {
        const stale = new Error('Signal or account changed before purchase. No buy sent; waiting for a fresh tick.');
        stale.staleSignal = true;
        throw stale;
    }

    try { onSelected(selected); } catch { /* UI callback does not change execution. */ }
    try { onProposal({ price: ask, proposalId }); } catch { /* UI callbacks never change broker execution. */ }

    // Persist the possible purchase before the money-moving call. Unlike display callbacks, failure must prevent dispatch.
    beforeBuy({price:ask,proposalId});
    let bought;
    try {
        bought = await request(api, { buy: proposalId, price: ask }, freshBuy);
    } catch (error) {
        if (error?.staleSignal || error?.overUnderCooldown) throw error;
        const classification = classifyBulkFailure(error, 'buy');
        if (classification.status === 'skipped') throw Object.assign(Error('Purchase canceled before dispatch.'),{staleSignal:true});
        if (classification.status === 'unconfirmed') {
            const uncertain = new Error(
                'Purchase confirmation was lost. Check Deriv account statement; automatic trading is blocked. ' + errorMessage(error)
            );
            uncertain.unconfirmed = true;
            throw uncertain;
        }
        throw error;
    }

    if (!/^\d+$/.test(String(bought?.buy?.contract_id ?? '')) || !Number.isSafeInteger(Number(bought?.buy?.contract_id))) {
        const uncertain = new Error(
            'Purchase response had no contract ID. Check Deriv statement; automatic trading is blocked.'
        );
        uncertain.unconfirmed = true;
        throw uncertain;
    }
    const contractId = String(bought.buy.contract_id);
    const price = Number(bought.buy.buy_price ?? ask);
    if (!Number.isFinite(price) || price<=0 || price>stake+1e-9) throw Object.assign(Error('Unknown purchase price for '+contractId+'. Check Deriv statement.'),{unconfirmed:true});
    try { onBought({ contractId, price, symbol, digit, accountId }); } catch { /* Broker confirmation still authoritative. */ }

    // The session scheduler owns purchase slots. This worker observes only its confirmed contract.
    for (let poll = 0; poll < 15; poll += 1) {
        if (!canObserve()) {
            const uncertain = new Error('Account changed or WebSocket disconnected before settlement. Reconcile contract ' + contractId + ' manually.');
            uncertain.unconfirmed = true;
            throw uncertain;
        }
        await sleep(poll === 0 ? 1200 : 2000);
        try {
            const reply = await request(
                api, { proposal_open_contract: 1, contract_id: Number(contractId) }, canObserve, 12000, 'settlement'
            );
            const contract = reply?.proposal_open_contract;
            if (isVerifiedSettlement(contract) && String(contract.contract_id) === contractId) {
                return {
                    contractId,
                    price: Number.isFinite(price) ? price : ask,
                    profit: Number(contract.profit),
                    status: Number(contract.profit) >= 0 ? 'won' : 'lost',
                    symbol, digit, accountId, contractType,
                    entrySpot: contract.entry_spot ?? null,
                    exitSpot: contract.exit_spot ?? null,
                    entryTickTime: contract.entry_tick_time ?? null,
                    exitTickTime: contract.exit_tick_time ?? null,
                };
            }
        } catch (error) {
            if (!canObserve()) break;
            if (error?.overUnderCooldown) poll--;
            // A transient status-request error does not justify a second buy.
        }
    }
    const unresolved = new Error('Contract ' + contractId + ' has no verified settlement yet. Check Deriv statement before rearming.');
    unresolved.unconfirmed = true;
    throw unresolved;
};
