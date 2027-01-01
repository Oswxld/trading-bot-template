/* [AI] - Analytics removed - utility functions moved to @/utils/account-helpers */
import { getAccountId, getAccountType, removeUrlParameter } from '@/utils/account-helpers';
import { parseFiniteBalance } from '@/utils/balance-utils';
import { observeWebsitePurchases } from '@/services/copy-trading-events.mjs';
/* [/AI] */
import CommonStore from '@/stores/common-store';
import { DerivWSAccountsService } from '@/services/derivws-accounts.service';
import {
    isAdminTestActive,
    isAdminTestTransportReady,
    isAdminTestSessionReady,
} from '@/services/admin-test-kit';
import { TAccount, TAuthData } from '@/types/api-types';
import { clearAuthData } from '@/utils/auth-utils';
import { handleBackendError, isBackendError } from '@/utils/error-handler';
import { activeSymbolsProcessorService } from '../../../../services/active-symbols-processor.service';
import { observer as globalObserver } from '../../utils/observer';
import { doUntilDone, socket_state } from '../tradeEngine/utils/helpers';
import {
    account_list$,
    authData$,
    CONNECTION_STATUS,
    setAccountList,
    setAuthData,
    setConnectionStatus,
    setIsAuthorized,
    setIsAuthorizing,
} from './observables/connection-status-stream';
import ApiHelpers from './api-helpers';
import { OAuthTokenExchangeService } from '@/services/oauth-token-exchange.service';
import { hasActiveBulkRun } from '@/pages/bulk-trader/bulk-request-safety';
import { openStandbyAccount } from './standby-account';
import { generateDerivApiInstance, selectDerivConnection, V2GetActiveAccountId } from './appId';
import chart_api from './chart-api';
import { startLiveAccountStreams } from './live-account-streams';

type CurrentSubscription = {
    id: string;
    unsubscribe: () => void;
};

type SubscriptionPromise = Promise<{
    subscription: CurrentSubscription;
}>;

type TApiBaseApi = {
    connection: {
        readyState: keyof typeof socket_state;
        addEventListener: (event: string, callback: () => void) => void;
        removeEventListener: (event: string, callback: () => void) => void;
    };
    send: (data: unknown) => Promise<any>;
    disconnect: () => void;
    authorize: (token: string) => Promise<{ authorize: TAuthData; error: unknown }>;

    onMessage: () => {
        subscribe: (callback: (message: unknown) => void) => {
            unsubscribe: () => void;
        };
    };
} & Awaited<ReturnType<typeof generateDerivApiInstance>>;

type AccountObserver = (session: { api: TApiBaseApi; account: string; current: () => boolean }) => () => void;
type AccountSession = {
    api: TApiBaseApi;
    streams?: ReturnType<typeof startLiveAccountStreams>;
    current: () => boolean;
    attach: (observe: AccountObserver) => void;
    detach: (observe: AccountObserver) => void;
    retire: () => void;
};

class APIBase {
    api: TApiBaseApi | null = null;
    token: string = '';
    account_id: string = '';
    pip_sizes = {};
    account_info = {};
    is_running = false;
    is_starting = false;
    subscriptions: CurrentSubscription[] = [];
    time_interval: ReturnType<typeof setInterval> | null = null;
    has_active_symbols = false;
    is_stopping = false;
    active_symbols: any[] = [];
    current_auth_subscriptions: SubscriptionPromise[] = [];
    is_authorized = false;
    active_symbols_promise: Promise<any[] | undefined> | null = null;
    common_store: CommonStore | undefined;
    reconnection_attempts: number = 0;
    private initializing?: { account: string | null; task: Promise<void> };
    private readonly handleOpen = () => this.onsocketopen();
    private readonly handleClose = () => this.onsocketclose();
    private readonly sessions = new Map<string, AccountSession>();
    private readonly pending = new Map<string, { controller: AbortController; task: Promise<AccountSession> }>();
    private readonly retries = new Map<string, ReturnType<typeof setTimeout>>();
    private readonly observers = new Set<AccountObserver>();
    private sessionToken: string | null = null;
    private switching = false;
    private reconnecting_local_simulator = false;
    private local_simulation_recovery: Promise<boolean> | null = null;
    private local_simulation_authorization: Promise<any> | null = null;

    // Constants for timeouts - extracted magic numbers for better maintainability
    private readonly ACTIVE_SYMBOLS_TIMEOUT_MS = 10000; // 10 seconds
    private readonly ENRICHMENT_TIMEOUT_MS = 10000; // 10 seconds
    private readonly MAX_RECONNECTION_ATTEMPTS = 5; // Maximum number of reconnection attempts before session reset

    unsubscribeAllSubscriptions = () => {
        this.sessionToken = null;
        this.pending.forEach(({ controller }) => controller.abort());
        this.pending.clear();
        this.retries.forEach(timer => clearTimeout(timer));
        this.retries.clear();
        if (this.time_interval) clearInterval(this.time_interval);
        this.time_interval = null;
        this.sessions.forEach(session => {
            session.retire();
            if (session.api !== this.api) session.api.disconnect();
        });
        const owner = this.api;
        this.current_auth_subscriptions.forEach(promise => {
            void promise.then(({ subscription }) => {
                if (subscription?.id && owner?.connection.readyState === 1) {
                    return owner.send({ forget: subscription.id });
                }
            }).catch(() => undefined);
        });
        this.current_auth_subscriptions = [];
    };

    onsocketopen() {
        setConnectionStatus(CONNECTION_STATUS.OPENED);

        // Reset reconnection attempts on successful connection
        this.reconnection_attempts = 0;

        const currentClientStore = globalObserver.getState('client.store');
        if (currentClientStore) {
            currentClientStore.setIsAccountRegenerating(false);
        }

        this.handleTokenExchangeIfNeeded();
    }

    private async handleTokenExchangeIfNeeded() {
        // Simulated accounts must never be replaced by a stale OAuth URL
        // account_id. Authorize exclusively through the in-memory API.
        if (isAdminTestActive()) {
            if (getAccountId()) await this.authorizeAndSubscribe();
            return;
        }
        const urlParams = new URLSearchParams(window.location.search);
        const account_id = urlParams.get('account_id');
        const accountType = urlParams.get('account_type');

        if (account_id) {
            localStorage.setItem('active_loginid', account_id);
            // Remove account_id from URL after storing
            removeUrlParameter('account_id');
        }
        if (accountType) {
            localStorage.setItem('account_type', accountType);
            // Remove account_type from URL after storing
            removeUrlParameter('account_type');
        }

        // Check if we have an account_id from URL or localStorage
        let activeAccountId: string | null = getAccountId();

        // If no account_id in localStorage, check sessionStorage for accounts
        if (!activeAccountId) {
            try {
                const storedAccounts = sessionStorage.getItem('deriv_accounts');
                if (storedAccounts) {
                    const accounts = JSON.parse(storedAccounts);
                    if (accounts && accounts.length > 0 && accounts[0].account_id) {
                        // Use the first account as default
                        const accountId = accounts[0].account_id as string;
                        activeAccountId = accountId;
                        localStorage.setItem('active_loginid', accountId);

                        // Set account type based on account_id prefix
                        const isDemo = accountId.startsWith('VRT') || accountId.startsWith('VRTC');
                        localStorage.setItem('account_type', isDemo ? 'demo' : 'real');
                    }
                }
            } catch (error) {
                console.error('[APIBase] Error reading accounts from sessionStorage:', error);
            }
        }

        // Now proceed with normal authorization if we have an account_id
        if (activeAccountId) {
            setIsAuthorizing(true);
            await this.authorizeAndSubscribe();
        }
    }

    onsocketclose() {
        this.unsubscribeAllSubscriptions();
        this.is_authorized = false;
        setConnectionStatus(CONNECTION_STATUS.CLOSED);
        this.reconnectIfNotConnected();
    }

    async init(force_create_connection = false): Promise<void> {
        // The access gate authenticates before AppRoot mounts. Mounting a second
        // consumer must not forget the streams or disable an already enabled Run.
        const account = getAccountId();
        if (this.initializing) {
            if (this.initializing.account === account) return this.initializing.task;
            await this.initializing.task.catch(() => undefined);
            return this.init(true);
        }
        const state = this.api?.connection.readyState;
        if (!force_create_connection && (state === 0 || state === 1)) return;

        const task = this.openConnection(force_create_connection);
        this.initializing = { account, task };
        try {
            await task;
        } finally {
            if (this.initializing?.task === task) this.initializing = undefined;
        }
    }

    private async openConnection(force_create_connection: boolean) {
        this.toggleRunButton(true);
        if (!force_create_connection) this.reconnection_attempts = 0;

        if (this.api?.connection) {
            this.unsubscribeAllSubscriptions();
            this.api.connection.removeEventListener('open', this.handleOpen);
            this.api.connection.removeEventListener('close', this.handleClose);
            ApiHelpers.disposeInstance();
            setConnectionStatus(CONNECTION_STATUS.CLOSED);
            this.api.disconnect();
        }

        this.is_authorized = false;
        this.account_info = {};
        if (isAdminTestActive()) setIsAuthorized(false);
        this.api = await generateDerivApiInstance();
        this.api.connection.addEventListener('open', this.handleOpen);
        this.api.connection.addEventListener('close', this.handleClose);
        const activeLoginId = getAccountId();
        if (activeLoginId) globalObserver.getState('client.store')?.setWebSocketLoginId(activeLoginId);
        if (this.api.connection.readyState === 1) this.onsocketopen();

        const hasAccountID = V2GetActiveAccountId();

        if (!this.has_active_symbols && !hasAccountID) {
            this.active_symbols_promise = this.getActiveSymbols().then(() => undefined);
        }

        this.initEventListeners();

        if (this.time_interval) clearInterval(this.time_interval);
        this.time_interval = null;

        chart_api.init(force_create_connection, this.api);
    }

    getConnectionStatus() {
        if (this.api?.connection) {
            const ready_state = this.api.connection.readyState;
            return socket_state[ready_state as keyof typeof socket_state] || 'Unknown';
        }
        return 'Socket not initialized';
    }

    endSession() {
        this.is_authorized = false;
        this.api?.connection.removeEventListener('open', this.handleOpen);
        this.api?.connection.removeEventListener('close', this.handleClose);
        this.unsubscribeAllSubscriptions();
        this.api = null;
        this.account_id = this.token = '';
        this.account_info = {};
        chart_api.dispose();
        window.removeEventListener('online', this.reconnectIfNotConnected);
        window.removeEventListener('focus', this.reconnectIfNotConnected);
    }

    terminate() {
        // eslint-disable-next-line no-console
        if (this.api) this.api.disconnect();
    }

    initEventListeners() {
        if (window) {
            window.addEventListener('online', this.reconnectIfNotConnected);
            window.addEventListener('focus', this.reconnectIfNotConnected);
        }
    }

    async createNewInstance(account_id: string) {
        if (this.account_id !== account_id) {
            await this.init();
        }
    }

    /**
     * Re-establish the local-only mock API and wait until the selected simulated
     * account is authorized. Never allow a real Deriv socket to satisfy this
     * check. Shared by the automatic reconnect handler and Bot Builder Run.
     */
    async ensureAdminTestSession(): Promise<boolean> {
        if (!isAdminTestActive()) return false;
        if (this.local_simulation_recovery) return this.local_simulation_recovery;

        this.reconnecting_local_simulator = true;
        const recover = async () => {
            const socket = this.api?.connection;
            const mock = this.api as (TApiBaseApi & {
                isAdminSimulation?: boolean;
                simulatedAccountId?: string;
            }) | null;
            if (!mock || mock.isAdminSimulation !== true ||
                mock.simulatedAccountId !== getAccountId() ||
                (socket && socket.readyState > 1)) {
                await this.init(true);
            }

            const connection = this.api?.connection;
            if (!connection) return false;
            if (connection.readyState === 0) {
                const opened = await new Promise<boolean>(resolve => {
                    let timer: ReturnType<typeof setTimeout>;
                    const onOpen = () => done(true);
                    const onClose = () => done(false);
                    const done = (ready: boolean) => {
                        clearTimeout(timer);
                        connection.removeEventListener('open', onOpen);
                        connection.removeEventListener('close', onClose);
                        resolve(ready);
                    };
                    connection.addEventListener('open', onOpen);
                    connection.addEventListener('close', onClose);
                    timer = setTimeout(() => done(false), 5000);
                });
                if (!opened) return false;
            }

            if (!isAdminTestTransportReady(this)) return false;
            if (!isAdminTestSessionReady(this)) await this.authorizeAndSubscribe();
            return isAdminTestSessionReady(this);
        };

        this.local_simulation_recovery = recover().finally(() => {
            this.reconnecting_local_simulator = false;
            this.local_simulation_recovery = null;
        });
        return this.local_simulation_recovery;
    }

    reconnectIfNotConnected = () => {
        if (isAdminTestActive()) {
            // The Admin Test Kit has a local-only transport and no OAuth
            // credentials. Losing/replacing its in-memory connection must NOT
            // clear the selected account or turn the header into Log in.
            // Multiple close/focus listeners may fire during Bot Builder runs;
            // allow only one connection replacement at a time.
            if ((!this.api || this.api.connection?.readyState > 1) && !this.reconnecting_local_simulator) {
                void this.ensureAdminTestSession()
                    .catch(error => console.error('Local simulation reconnect failed:', error));
            }
            return;
        }

        if (this.initializing) return;
        if (this.api?.connection?.readyState && this.api?.connection?.readyState > 1) {
            this.reconnection_attempts += 1;

            if (this.reconnection_attempts >= this.MAX_RECONNECTION_ATTEMPTS) {
                // Reset reconnection counter
                this.reconnection_attempts = 0;

                // Properly handle logout through the API
                setIsAuthorized(false);
                setAccountList([]);
                setAuthData(null);

                // Clear necessary storage items
                localStorage.removeItem('active_loginid');
                localStorage.removeItem('account_type');
                localStorage.removeItem('accountsList');
                localStorage.removeItem('clientAccounts');
            }

            void this.init(true).catch(() => console.warn('[Deriv] Account reconnect failed.'));
        }
    };

    async authorizeAndSubscribe() {
        if (!isAdminTestActive()) return this.authorizeAndSubscribeInner();
        // Never authorize an Admin Test Kit account on a genuine broker socket.
        if (!isAdminTestTransportReady(this)) return;
        // onsocketopen(), session recovery, and Run can all request local
        // authorization together. Send a single balance/subscription handshake.
        if (this.local_simulation_authorization) return this.local_simulation_authorization;
        const pending = this.authorizeAndSubscribeInner();
        this.local_simulation_authorization = pending;
        try {
            return await pending;
        } finally {
            if (this.local_simulation_authorization === pending) this.local_simulation_authorization = null;
        }
    }

    private async authorizeAndSubscribeInner() {
        if (!this.api) return;

        const purchaseApi = this.api;
        const purchaseSocket = purchaseApi.connection;
        const purchaseAccount = getAccountId() || '';
        const current = () => this.api === purchaseApi && purchaseApi.connection === purchaseSocket &&
            purchaseSocket.readyState === 1 && (getAccountId() || '') === purchaseAccount;
        this.account_id = purchaseAccount;
        setIsAuthorizing(true);

        try {
            const { balance, error } = await purchaseApi.balance();
            if (!current()) return;

            if (error) {
                const errorMessage = isBackendError(error)
                    ? handleBackendError(error)
                    : error.message || 'Authorization failed';

                // Authorization error
                console.error('Authorization error:', errorMessage);

                setIsAuthorizing(false);
                return { ...error, localizedMessage: errorMessage };
            }

            const liveAccount = !isAdminTestActive();
            const brokerBalance = liveAccount ? parseFiniteBalance(balance?.balance) : null;
            const authorizedLoginId = balance?.loginid || (liveAccount ? this.account_id : '');
            if (liveAccount && (
                brokerBalance === null ||
                !authorizedLoginId ||
                (balance?.account_id != null && String(balance.account_id) !== authorizedLoginId) ||
                (balance?.loginid && this.account_id && balance.loginid !== this.account_id)
            )) {
                throw new Error('Deriv did not return a valid balance for the selected account.');
            }

            this.account_info = {
                balance: brokerBalance ?? balance?.balance,
                currency: balance?.currency,
                loginid: authorizedLoginId,
            };
            this.token = authorizedLoginId;

            const storedAccounts = DerivWSAccountsService.getStoredAccounts();
            const verified = liveAccount && storedAccounts?.find(row => row.account_id === authorizedLoginId);
            const account_type = (verified && verified.account_type) || getAccountType(authorizedLoginId);
            const currentAccount = authorizedLoginId
                ? {
                      balance: brokerBalance ?? balance?.balance ?? 0,
                      currency: balance?.currency || 'USD',
                      is_virtual: account_type === 'real' ? 0 : 1,
                      loginid: authorizedLoginId,
                  }
                : null;

            // Build full account list from sessionStorage (populated during OAuth flow)
            // Falls back to just the current account if sessionStorage has no data
            const accountList =
                storedAccounts && storedAccounts.length > 0
                    ? storedAccounts
                          .filter(a => !a.status || a.status === 'active')
                          .map(a => ({
                              // The selected account is refreshed by its live, OTP-bound
                              // broker response, not an earlier REST snapshot.
                              balance: liveAccount && a.account_id === authorizedLoginId
                                  ? brokerBalance ?? 0
                                  : parseFiniteBalance(a.balance) ?? 0,
                              currency: a.currency || 'USD',
                              is_virtual: a.account_type === 'demo' ? 1 : 0,
                              loginid: a.account_id,
                          }))
                    : currentAccount
                      ? [currentAccount]
                      : [];

            setAccountList(accountList); // Observable stream
            setAuthData({
                balance: brokerBalance ?? balance?.balance,
                currency: balance?.currency,
                loginid: authorizedLoginId,
                is_virtual: account_type === 'real' ? 0 : 1,
                account_list: accountList,
            });

            const isDemo = account_type === 'demo';

            if (isDemo) {
                localStorage.setItem('account_type', 'demo');
            } else {
                localStorage.setItem('account_type', 'real');
            }

            globalObserver.emit('api.authorize', {
                account_list: accountList,
                current_account: {
                    loginid: authorizedLoginId,
                    currency: balance?.currency || 'USD',
                    is_virtual: account_type === 'real' ? 0 : 1,
                    balance: brokerBalance ?? (typeof balance?.balance === 'number' ? balance.balance : undefined),
                },
            });

            // Update the WebSocket login ID in the client store
            const currentClientStore = globalObserver.getState('client.store');
            if (currentClientStore && authorizedLoginId) {
                currentClientStore.setWebSocketLoginId(authorizedLoginId);
            }

            setIsAuthorized(true);
            this.is_authorized = true;
            localStorage.setItem('client_account_details', JSON.stringify(accountList));
            localStorage.setItem('client.country', balance?.country);

            if (authorizedLoginId) {
                localStorage.setItem('active_loginid', authorizedLoginId);
            }

            // Log the signed-in user's broker accounts after successful authorization,
            // including real/demo switches. Never log credentials, tokens or balances.
            // Keep simulated accounts out of these genuine broker diagnostics.
            if (liveAccount && authorizedLoginId) {
                console.info('[Deriv] Trading accounts:', accountList.map(account => ({
                    account_id: account.loginid,
                    account_type: account.is_virtual ? 'demo' : 'real',
                    currency: account.currency,
                    active: account.loginid === authorizedLoginId,
                })));
                console.info('[Deriv] Active trading account:', authorizedLoginId);
            }

            if (this.has_active_symbols) {
                this.toggleRunButton(false);
            } else {
                this.active_symbols_promise = this.getActiveSymbols();
            }
            if (liveAccount) {
                this.sessionToken = OAuthTokenExchangeService.getAccessToken();
                this.attachLiveStreams(purchaseApi, authorizedLoginId);
                if (this.sessionToken && !this.time_interval) {
                    this.time_interval = setInterval(() => {
                        for (const owner of this.sessions.values()) {
                            if (owner.api !== this.api && owner.current()) void owner.api.send({ time: 1 }).catch(() => undefined);
                        }
                    }, 30000);
                    const alternate = accountList.find(row => row.loginid !== authorizedLoginId &&
                        row.is_virtual !== currentAccount?.is_virtual);
                    if (alternate) {
                        void this.prepareAccount(alternate.loginid).catch(() => this.scheduleStandby(alternate.loginid));
                    }
                }
            } else {
                void this.subscribe().catch(() => console.warn('Simulator subscriptions unavailable.'));
            }
        } catch (e) {
            if (!current()) return;
            this.is_authorized = false;
            // A transient error in the local in-memory test transport is
            // not an OAuth failure. Never erase the selected fake account.
            if (!isAdminTestActive()) clearAuthData();
            setIsAuthorized(false);
            globalObserver.emit('Error', e);
        } finally {
            if (this.api === purchaseApi) setIsAuthorizing(false);
        }
    }

    // A report listener follows the account socket, independently of which
    // account is currently visible. Detach it only when that socket retires.
    observeAccountConnections(observe: AccountObserver) {
        this.observers.add(observe);
        for (const session of this.sessions.values()) session.attach(observe);
        return () => {
            this.observers.delete(observe);
            for (const session of this.sessions.values()) session.detach(observe);
        };
    }

    private attachLiveStreams(api: TApiBaseApi, account: string) {
        if (this.sessions.has(account)) return;
        const socket = api.connection;
        const currency = account_list$.value?.find(row => row.loginid === account)?.currency || '';
        const current = (): boolean => this.sessions.get(account)?.api === api &&
            api.connection === socket && socket.readyState === 1 && this.is_authorized &&
            this.sessionToken === OAuthTokenExchangeService.getAccessToken() && !isAdminTestActive();
        const cleanup = new Map<AccountObserver, () => void>();
        const detach = (observer: AccountObserver) => {
            cleanup.get(observer)?.();
            cleanup.delete(observer);
        };
        const retire = () => {
            if (this.sessions.get(account)?.api !== api) return;
            this.sessions.delete(account);
            socket.removeEventListener('close', onClose);
            streams.stop();
            cleanup.forEach((_, observer) => detach(observer));
        };
        const onClose = () => {
            if (api === this.api) return; // active reconnect belongs to APIBase
            retire();
            this.scheduleStandby(account);
        };
        const session: AccountSession = {
            api, current, retire, detach,
            attach: observer => {
                if (!cleanup.has(observer)) cleanup.set(observer, observer({ api, account, current }));
            },
        };
        this.sessions.set(account, session);
        socket.addEventListener('close', onClose);
        const streams = session.streams = startLiveAccountStreams({
            account, currency, current,
            send: request => api.send(request),
            listen: receive => api.onMessage().subscribe((event: any) => receive(event?.data ?? event)),
            publish: balance => {
                const auth = authData$.value;
                if (!auth || !current()) return;
                const accounts = (account_list$.value ?? []).map(row =>
                    row.loginid === account ? { ...row, balance } : row
                );
                setAccountList(accounts);
                // Background balances may only update their own menu row.
                if (this.api !== api || auth.loginid !== account || getAccountId() !== account) return;
                this.account_info = { ...this.account_info, balance };
                const client = globalObserver.getState('client.store');
                if (client?.loginid === account) client.setBalance(String(balance));
                setAuthData({ ...auth, balance, account_list: accounts });
            },
        });
        for (const observe of this.observers) session.attach(observe);
        observeWebsitePurchases(socket, () => {
            if (!current() || this.api !== api || this.account_id !== account || getAccountId() !== account) return null;
            return { accountId: account, currency };
        });
    }

    private scheduleStandby(id: string, attempt = 0) {
        if (!this.sessionToken || this.sessions.has(id) || attempt >= 3 || this.retries.has(id)) return;
        this.retries.set(id, setTimeout(() => {
            this.retries.delete(id);
            if (this.sessions.has(id) || !this.is_authorized || this.account_id === id) return;
            this.prepareAccount(id).catch(() => this.scheduleStandby(id, attempt + 1));
        }, 3000 * 2 ** attempt));
    }

    private async prepareAccount(id: string): Promise<AccountSession> {
        const existing = this.sessions.get(id);
        if (existing?.current()) return existing;
        const pending = this.pending.get(id);
        if (pending) return pending.task;
        const token = this.sessionToken;
        const source = this.sessions.get(this.account_id);
        if (!token || !source?.current() || !account_list$.value?.some(row => row.loginid === id)) {
            throw Error('Account unavailable');
        }
        const controller = new AbortController();
        const { signal } = controller;
        const timeout = setTimeout(() => controller.abort(), 12000);
        const task = Promise.race([
            openStandbyAccount(token, id, signal),
            new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(Error('Switch cancelled')))),
        ]).then(({ api, row }) => {
            const rows = account_list$.value ?? [];
            const expected = rows.find(item => item.loginid === id);
            if (signal.aborted || !source.current() || api.connection.readyState !== 1 ||
                !expected || expected.currency !== row.currency || Number(expected.is_virtual) !== row.is_virtual) {
                api.disconnect();
                throw Error('Session changed');
            }
            existing?.retire();
            setAccountList(rows.map(item => item.loginid === id ? row : item));
            this.attachLiveStreams(api, id);
            return this.sessions.get(id)!;
        }).finally(() => {
            clearTimeout(timeout);
            if (this.pending.get(id)?.controller === controller) this.pending.delete(id);
        });
        this.pending.set(id, { task, controller });
        return task;
    }

    // Only the selection changes. Never emit CLOSED, clear authorization or
    // hand an in-flight strategy a new execution socket.
    async switchAccount(id: string, busy: () => boolean = () => false) {
        const from = this.account_id;
        const source = this.sessions.get(from);
        const selection = getAccountId();
        const blocked = () => busy() || this.is_starting || this.is_running || this.is_stopping || hasActiveBulkRun(from) || hasActiveBulkRun(id);
        if (blocked()) return 'busy';
        if (this.switching || !source?.current() || (selection !== from && selection !== id)) return 'failed';
        if (from === id) return 'ok';
        this.switching = true;
        try {
            const next = await this.prepareAccount(id);
            if (blocked()) return 'busy';
            const rows = account_list$.value ?? [];
            const row = rows.find(item => item.loginid === id);
            if (!row || !next.current() || !source.current() || this.api !== source.api ||
                authData$.value?.loginid !== from || getAccountId() !== selection) return 'failed';

            localStorage.setItem('active_loginid', id);
            source.api.connection.removeEventListener('open', this.handleOpen);
            source.api.connection.removeEventListener('close', this.handleClose);
            this.api = next.api;
            selectDerivConnection(next.api);
            next.api.connection.addEventListener('close', this.handleClose);
            this.account_id = this.token = id;
            this.account_info = { ...row };
            localStorage.setItem('account_type', row.is_virtual ? 'demo' : 'real');
            setAuthData({ ...row, account_list: rows });
            globalObserver.emit('api.authorize', { account_list: rows, current_account: row });
            return 'ok';
        } catch {
            return 'failed';
        } finally {
            this.switching = false;
        }
    }

    beginAccountRefresh() {
        const account = this.account_id;
        const session = this.sessions.get(account);
        const versions = new Map(Array.from(this.sessions, ([id, owner]) => [id, owner.streams?.revision]));
        return (accounts: TAccount[]) => {
            if (!session?.current() || account !== getAccountId() || this.account_id !== account) return;
            const previous = account_list$.value ?? [];
            const merged = accounts.map(row => this.sessions.has(row.loginid)
                ? previous.find(item => item.loginid === row.loginid) ?? row : row);
            for (const row of previous) {
                if (this.sessions.has(row.loginid) && !merged.some(item => item.loginid === row.loginid)) merged.push(row);
            }
            setAccountList(merged);
            for (const row of accounts) {
                const streams = this.sessions.get(row.loginid)?.streams;
                if (streams && streams.revision === versions.get(row.loginid)) streams.acceptBalance(row);
            }
        };
    }

    async subscribe() {
        const subscribeToStream = (streamName: string) => {
            return doUntilDone(
                () => {
                    const subscription = this.api?.send({
                        [streamName]: 1,
                        subscribe: 1,
                    });

                    if (subscription) {
                        this.current_auth_subscriptions.push(subscription);
                    }
                    return subscription;
                },
                [],
                this
            );
        };

        const streamsToSubscribe = ['balance', 'transaction', 'proposal_open_contract'];

        await Promise.all(streamsToSubscribe.map(subscribeToStream));
    }

    getActiveSymbols = async () => {
        if (!this.api) {
            throw new Error('API connection not available for fetching active symbols');
        }

        try {
            // Add timeout to prevent hanging
            const timeout = new Promise((_, reject) =>
                setTimeout(() => reject(new Error('Active symbols fetch timeout')), this.ACTIVE_SYMBOLS_TIMEOUT_MS)
            );

            const activeSymbolsPromise = doUntilDone(() => this.api?.send({ active_symbols: 'brief' }), [], this);

            const apiResult = await Promise.race([activeSymbolsPromise, timeout]);

            const { active_symbols = [], error = {} } = apiResult as any;

            if (error && Object.keys(error).length > 0) {
                throw new Error(`Active symbols API error: ${error.message || 'Unknown error'}`);
            }

            if (!active_symbols.length) {
                throw new Error('No active symbols received from API');
            }

            this.has_active_symbols = true;

            // Process active symbols using the dedicated service with fallback
            try {
                const enrichmentTimeout = new Promise<never>((_, reject) =>
                    setTimeout(() => reject(new Error('Enrichment timeout')), this.ENRICHMENT_TIMEOUT_MS)
                );

                const enrichmentPromise = activeSymbolsProcessorService.processActiveSymbols(active_symbols);
                const processedResult = await Promise.race([enrichmentPromise, enrichmentTimeout]);

                this.active_symbols = processedResult.enrichedSymbols;
                this.pip_sizes = processedResult.pipSizes;
            } catch (enrichmentError) {
                console.warn('Symbol enrichment failed, using raw symbols:', enrichmentError);
                // Fallback to raw symbols if enrichment fails
                this.active_symbols = active_symbols;
                this.pip_sizes = {};
            }

            this.toggleRunButton(false);
            return this.active_symbols;
        } catch (error) {
            console.error('Failed to fetch and process active symbols:', error);
            throw error;
        }
    };

    toggleRunButton = (toggle: boolean) => {
        const run_button = document.querySelector('#db-animation__run-button');
        if (!run_button) return;
        (run_button as HTMLButtonElement).disabled = toggle;
    };

    setIsRunning(toggle = false) {
        this.is_running = toggle;
    }

    pushSubscription(subscription: CurrentSubscription) {
        this.subscriptions.push(subscription);
    }

    clearSubscriptions() {
        this.subscriptions.forEach(s => s.unsubscribe());
        this.subscriptions = [];

        // Resetting timeout resolvers
        const global_timeouts = globalObserver.getState('global_timeouts') ?? [];

        global_timeouts.forEach((_: unknown, i: number) => {
            clearTimeout(i);
        });
    }
}

export const api_base = new APIBase();
