import { parseFiniteBalance } from '@/utils/balance-utils';

type Wallet = { loginid?: string; account_id?: string; balance?: unknown; currency?: string };
type Frame = {
    error?: { code?: string };
    msg_type?: string;
    balance?: Wallet;
    buy?: { contract_id?: number | string };
    sell?: unknown;
    transaction?: { action?: string };
    proposal_open_contract?: { is_sold?: boolean | number | string };
    echo_req?: { passthrough?: { walletRevision?: number } };
};

type Options = {
    account: string;
    currency: string;
    current: () => boolean;
    send: (request: Record<string, unknown>) => Promise<Frame>;
    listen: (receive: (frame: Frame) => void) => { unsubscribe: () => void };
    publish: (amount: number) => void;
};

// One owner per authenticated socket, independent of the current tab or bot.
// Never await the first transaction or open contract before listening for balances.
export function startLiveAccountStreams({ account, currency, current, send, listen, publish }: Options) {
    let stopped = false;
    let revision = 0;
    let lastRead = -Infinity;
    let fallback: ReturnType<typeof setTimeout> | undefined;
    const retries = new Set<ReturnType<typeof setTimeout>>();
    const active = () => !stopped && current();

    const acceptBalance = (wallet?: Wallet) => {
        if (!wallet || !active()) return;
        if ([wallet.loginid, wallet.account_id].some(id => id != null && String(id) !== account)) return;
        if (currency && wallet.currency && wallet.currency !== currency) return;
        const amount = parseFiniteBalance(wallet.balance);
        if (amount === null) return;
        revision++;
        clearTimeout(fallback);
        fallback = undefined;
        publish(amount);
    };

    // A burst of fills needs at most one read if the normal balance event is
    // absent. Never compute money from profit or replay an order.
    const scheduleRead = () => {
        // Discard reads and menu snapshots started before this activity.
        revision++;
        if (fallback !== undefined) return;
        const delay = Math.max(900, lastRead + 5000 - Date.now());
        fallback = setTimeout(async () => {
            fallback = undefined;
            if (!active()) return;
            const walletRevision = revision;
            lastRead = Date.now();
            try {
                const reply = await send({ balance: 1, passthrough: { walletRevision } });
                if (walletRevision === revision && !reply?.error) acceptBalance(reply?.balance);
            } catch {
                // A later fill can schedule a new read. No polling loop.
            }
        }, delay);
    };

    const listener = listen(frame => {
        if (!active() || !frame || frame.error) return;
        if (frame.msg_type === 'balance') {
            const requested = frame.echo_req?.passthrough?.walletRevision;
            if (requested === undefined || requested === revision) acceptBalance(frame.balance);
        } else if (
            (frame.msg_type === 'buy' && frame.buy?.contract_id) ||
            (frame.msg_type === 'sell' && frame.sell) ||
            (frame.msg_type === 'transaction' && ['buy', 'sell'].includes(frame.transaction?.action ?? '')) ||
            (frame.msg_type === 'proposal_open_contract' &&
                [true, 1, '1'].includes(frame.proposal_open_contract?.is_sold ?? false))
        ) {
            scheduleRead();
        }
    });

    const subscribe = async (name: string, attempt = 0) => {
        if (!active()) return;
        try {
            const reply = await send({ [name]: 1, subscribe: 1 });
            if (!reply?.error) return;
            throw reply;
        } catch (error) {
            if (!active()) return;
            const code = (error as Frame)?.error?.code;
            if (code === 'AlreadySubscribed') return;
            if (attempt < 3 && ['RateLimit', 'CallError', 'DisconnectError'].includes(code ?? '')) {
                const timer = setTimeout(() => {
                    retries.delete(timer);
                    void subscribe(name, attempt + 1);
                }, (code === 'RateLimit' ? 10000 : 2000) * 2 ** attempt);
                retries.add(timer);
            } else {
                console.warn('[Deriv] Account stream unavailable:', name);
            }
        }
    };
    for (const name of ['balance', 'transaction', 'proposal_open_contract']) void subscribe(name);

    return {
        get revision() { return revision; },
        acceptBalance,
        stop() {
            stopped = true;
            clearTimeout(fallback);
            retries.forEach(timer => clearTimeout(timer));
            retries.clear();
            listener.unsubscribe();
        },
    };
}
