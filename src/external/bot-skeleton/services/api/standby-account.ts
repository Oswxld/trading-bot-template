import { DerivWSAccountsService } from '@/services/derivws-accounts.service';
import { parseFiniteBalance } from '@/utils/balance-utils';
import { createDerivConnection } from './appId';

// Request an OTP for this exact account. The ordinary login path chooses a
// default account and writes storage, which would expose a half-finished switch.
export async function openStandbyAccount(token: string, id: string, signal: AbortSignal) {
    const accounts = await DerivWSAccountsService.fetchAccountsList(token);
    signal.throwIfAborted();
    const target = accounts.find(row => row.account_id === id);
    if (!target || (target.status && target.status !== 'active') ||
        !['demo', 'real'].includes(target.account_type) || !target.currency) {
        throw Error('Account unavailable');
    }
    const url = await DerivWSAccountsService.fetchOTPWebSocketURL(token, id);
    signal.throwIfAborted();
    const api = createDerivConnection(url);
    const socket = api.connection;
    const close = () => api.disconnect();
    signal.addEventListener('abort', close);
    try {
        const closed = new Promise<never>((_, reject) => {
            socket.addEventListener('close', () => reject(Error('Connection closed')), { once: true });
        });
        if (socket.readyState === 0) {
            await Promise.race([closed, new Promise<void>(resolve =>
                socket.addEventListener('open', () => resolve(), { once: true }))]);
        }
        if (socket.readyState !== 1) throw Error('Connection unavailable');
        const { balance: wallet, error } = await Promise.race([closed, api.balance()]);
        signal.throwIfAborted();
        const balance = parseFiniteBalance(wallet?.balance);
        const is_virtual = target.account_type === 'demo' ? 1 : 0;
        if (error || balance === null || wallet?.currency !== target.currency ||
            [wallet?.loginid, wallet?.account_id].some(value => value != null && String(value) !== id) ||
            (wallet?.is_virtual != null && Number(wallet.is_virtual) !== is_virtual)) {
            throw Error('Account verification failed');
        }
        return { api, row: { loginid: id, currency: target.currency, balance, is_virtual } };
    } catch (error) {
        if (socket.readyState < 2) close();
        throw error;
    } finally {
        signal.removeEventListener('abort', close);
    }
}
