import { createEarlySettlementBuffer, isVerifiedSettlement } from '../bulk-trader/bulk-contract-monitor';

// APIBase already subscribes to all authenticated contract updates.
// Observe that stream, not a new per-order subscription. Only confirmed,
// matching settlements are allowed to resolve a purchased contract.
export function createCustomSettlementObserver({api, identitySafe, request}) {
    const early = createEarlySettlementBuffer();
    const pending = new Map();
    let disposed = false, listener;
    const valid = () => !disposed && identitySafe();
    const unavailable = () => Error('Settlement unavailable. Check the account statement.');
    const receive = contract => {
        if (!valid() || !isVerifiedSettlement(contract)) return;
        const id = String(contract.contract_id);
        const waiter = pending.get(id);
        if (waiter) waiter.resolve(contract);
        else early.remember(contract);
    };
    try {
        listener = api.onMessage().subscribe(event => {
            const data = event?.data || event;
            if (data?.msg_type === 'proposal_open_contract') receive(data.proposal_open_contract);
        });
    } catch {
        // A missed observer is recoverable through bounded status reads.
    }
    const waitFor = (contractId, initialDelayMs) => {
        const id = String(contractId);
        if (!valid()) return Promise.reject(unavailable());
        const cached = early.take(id);
        if (cached) return Promise.resolve(cached);
        if (pending.has(id)) return Promise.reject(Error('Duplicate settlement waiter.'));
        return new Promise((resolve, reject) => {
            let timer, done = false, checks = 0;
            const finish = (error, contract) => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                pending.delete(id);
                if (error) reject(error); else resolve(contract);
            };
            const eligible = () => !done && valid();
            const poll = async () => {
                if (!eligible()) { finish(unavailable()); return; }
                checks++;
                try {
                    const reply = await request({proposal_open_contract:1,contract_id:Number(id)}, eligible);
                    const contract = reply?.proposal_open_contract;
                    if (eligible() && String(contract?.contract_id) === id && isVerifiedSettlement(contract)) {
                        finish(null, contract);
                        return;
                    }
                } catch {
                    // A lost status reply is not a lost trade. Continue observing.
                }
                if (done) return;
                if (!valid() || checks >= 8) finish(unavailable());
                else timer = setTimeout(poll, 1200);
            };
            pending.set(id,{resolve:contract=>finish(null,contract),reject:()=>finish(unavailable())});
            // Polling is recovery only: a streamed settlement can resolve at
            // any time, including before the expected duration has elapsed.
            timer = setTimeout(poll, initialDelayMs);
        });
    };
    return {waitFor,dispose() {
        if (disposed) return;
        disposed = true;
        listener?.unsubscribe?.();
        for (const waiter of pending.values()) waiter.reject();
        early.clear();
    }};
}
