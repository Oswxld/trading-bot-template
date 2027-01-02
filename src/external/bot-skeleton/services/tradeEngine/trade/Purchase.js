import { observer as globalObserver } from '../../../utils/observer';
import { botReceipt } from './bot-receipt';
import { tradingRoute } from '../../../../../pages/copy-trading/broadcast-session.mjs';
import { DerivWSAccountsService } from '@/services/derivws-accounts.service';
import { OAuthTokenExchangeService } from '@/services/oauth-token-exchange.service';
import { isAdminTestActive } from '@/services/admin-test-kit';
import { reserveExternalTradingRequests } from '@/services/trading-request-budget';
import { requestBulkApi } from '@/pages/bulk-trader/bulk-api-request';
import {
    beginBotMasterPurchase, botMasterError, clearBotMasterSettlement, clearBotMasterUnsent, normalizeBotMasterPayload, prepareBotMasterQuote,
    readBotMasterPending, recordBotMasterReceipt, resolveBotMasterRoute,
} from './bot-master-routing.mjs';
import { LogTypes } from '../../../constants/messages';
import { api_base } from '../../api/api-base';
import { contractStatus, info, log } from '../utils/broadcast';
import { doUntilDone, getUUID, recoverFromError, tradeOptionToBuy } from '../utils/helpers';
import { purchaseSuccessful } from './state/actions';
import { BEFORE_PURCHASE } from './state/constants';

// Capture the Blockly purchase decision and the transport handoff. Reporting
// must never delay dispatch, reject a buy or replay a strategy.
function execution(owner, account, phase, type, symbol) {
    const at = performance.now();
    queueMicrotask(() => {
        try {
            globalObserver.emit('bot.execution', { owner, account, phase, type, symbol, at });
        } catch { /* Journal availability is independent of execution. */ }
    });
}

// Listen locally to the existing account feed during this one dispatch.
// No extra broker subscription or timeout. A receipt is still required.
function captureEarlyUpdates(api) {
    const frames = [];
    let subscription;
    try {
        subscription = api.onMessage?.().subscribe(({ data }) => {
            const frame = data?.proposal_open_contract;
            if (data?.error || !frame?.contract_id || !frame.transaction_ids?.buy) return;
            if (frames.length >= 32) frames.shift();
            frames.push(frame);
        });
    } catch { /* Normal receipt and status recovery remain available. */ }
    return {
        frames,
        close() {
            try { subscription?.unsubscribe(); } catch { /* Never affect the buy. */ }
        },
    };
}

let delayIndex = 0;
let purchase_reference;
let nextStatusRequest = 90000000 + Math.floor(Math.random() * 1000000);
const statusRequest = (api, contractId, canSend) => requestBulkApi({
    api, payload: { proposal_open_contract: 1, contract_id: contractId },
    reqId: ++nextStatusRequest, canSend,
});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export default Engine =>
    class Purchase extends Engine {
        purchase(contract_type) {
            if (this.store.getState().scope !== BEFORE_PURCHASE) return Promise.resolve();
            if (this.directPurchaseBlocked) return Promise.reject(this.directPurchaseBlocked);
            if (this.directPurchaseInFlight) return this.directPurchaseInFlight;
            // No role lookup or live credentials for the existing Admin Test Kit.
            if (api_base.api?.isAdminSimulation === true) return this.purchaseLegacy(contract_type);
            const accountId = this.accountInfo?.loginid;
            let pending, routing;
            try {
                if (!accountId) throw botMasterError('Bot account could not be verified. No purchase sent.');
                pending = readBotMasterPending(localStorage, accountId);
                // Always reconcile previous purchases, even after Stop Broadcasting.
                if (!pending) {
                    // Keep a bot on its original route until the next engine initialization.
                    if (!this.executionRoute || this.executionRoute.run !== this.initArgs) {
                        this.executionRoute = { run: this.initArgs, accountId,
                            routing: tradingRoute('bot', accountId, undefined, () => OAuthTokenExchangeService.getAccessToken()) };
                    }
                    routing = this.executionRoute.routing;
                    if (this.executionRoute.accountId !== accountId || (routing.broadcast && !routing.broadcast.isCurrent()))
                        throw botMasterError('Broadcast or account changed. Stop and restart the bot.');
                } else routing = {};
            } catch (error) {
                return Promise.reject(error);
            }
            if (this.masterPurchaseInFlight) return this.masterPurchaseInFlight;
            if (!pending) execution(api_base.api, accountId, 'signal', contract_type, this.tradeOptions?.symbol);
            if (!routing.broadcast && !pending) return this.purchaseDirect(contract_type);
            const task = this.purchaseWithMasterRoute(contract_type, routing, pending)
                .finally(() => { if (this.masterPurchaseInFlight === task) this.masterPurchaseInFlight = null; });
            this.masterPurchaseInFlight = task;
            return task;
        }

        async purchaseWithMasterRoute(contract_type, routing, pending) {
            try {
                const api = api_base.api, socket = api?.connection;
                const accountId = this.accountInfo?.loginid, currency = this.accountInfo?.currency;
                const options = this.tradeOptions;
                const getSessionToken = () => OAuthTokenExchangeService.getAccessToken();
                const token = getSessionToken();
                const identity = () => Boolean(token && getSessionToken() === token && accountId && currency &&
                    api_base.api === api && api?.connection === socket && socket?.readyState === 1 &&
                    api_base.is_authorized && api_base.account_id === accountId && api_base.account_info?.loginid === accountId &&
                    api_base.account_info?.currency === currency && localStorage.getItem('active_loginid') === accountId &&
                    !isAdminTestActive() && !api?.isAdminSimulation);
                const running = () => identity() && api_base.is_running && !api_base.is_stopping && !this.$scope.stopped;
                const canSend = () => running() && this.store.getState().scope === BEFORE_PURCHASE && this.tradeOptions === options;
                if (!canSend()) throw botMasterError('Master bot session changed. No purchase sent.');
                if (pending) {
                    if (pending.status === 'open') {
                        // A prior Run may have been stopped after its buy was acknowledged.
                        // Reconcile the exact receipt read-only, then require a fresh Run.
                        const response = await statusRequest(api, pending.contractId, canSend);
                        if (canSend() && clearBotMasterSettlement(localStorage, pending, response?.proposal_open_contract))
                            throw botMasterError('Previous master bot contract settled and was reconciled. Press Run again to start a new session.');
                    }
                    throw botMasterError('Previous master bot order is unresolved. Check the Deriv account statement before trading again.');
                }
                // Freeze the exact proposal and market tick at the strategy's
                // decision. A new tick during asynchronous role lookup must
                // not silently become a different trading signal.
                const quoteRequired = this.is_proposal_subscription_required;
                let observedQuote;
                if (quoteRequired) {
                    try { observedQuote = this.selectMasterProposal(contract_type); } catch { /* Only master route needs this evidence. */ }
                }
                const dispatchTick = this.masterDispatchTick;
                const route = await resolveBotMasterRoute({ ...routing, accountId, currency, getSessionToken,
                    fetchAccounts: token => DerivWSAccountsService.fetchAccountsList(token), canSend, canReceive: identity });
                if (!route.isCurrent()) throw botMasterError('Master bot account changed. No purchase sent.');
                if (route.kind === 'direct') return Promise.resolve().then(() => {
                    if (!route.isCurrent()) throw botMasterError('Bot account changed. No purchase sent.');
                    return this.purchaseDirect(contract_type);
                });
                if (route.kind !== 'server') throw botMasterError('Master bot route is unavailable. No purchase sent.');
                if (quoteRequired !== this.is_proposal_subscription_required)
                    throw botMasterError('Master bot proposal mode changed. No purchase sent.');
                const originalOrder = tradeOptionToBuy(contract_type, options);
                const sameTick = () => {
                    const current = this.masterDispatchTick;
                    return !!dispatchTick && current?.api === dispatchTick.api && current?.socket === dispatchTick.socket &&
                        current?.symbol === dispatchTick.symbol && current?.epoch === dispatchTick.epoch &&
                        current?.quote === dispatchTick.quote;
                };
                const quotePlan = () => {
                    if (!quoteRequired) return { payload:normalizeBotMasterPayload(originalOrder), quote:undefined };
                    if (!route.quoteEnabled || !sameTick() || this.selectMasterProposal(contract_type) !== observedQuote)
                        throw botMasterError('Master bot quote route unavailable or dispatch tick changed. No purchase sent.');
                    return prepareBotMasterQuote({ observation:observedQuote, tick:dispatchTick, currentOrder:originalOrder,
                        accountId, currency, api, socket });
                };
                const { payload, quote } = quotePlan();
                if (payload.parameters.currency !== currency) throw botMasterError('Master bot currency mismatch. No purchase sent.');
                const operationId = crypto.randomUUID();
                const send = route.prepare(payload, operationId, quote, { botReceipt: true });
                if (!route.isCurrent() || !reserveExternalTradingRequests(api, quote ? 3 : 2))
                    throw botMasterError('Master bot purchase capacity unavailable. No purchase sent.');
                // Repeat the quote and tick checks immediately before persisting.
                if (quote) quotePlan();
                const record = beginBotMasterPurchase(localStorage, accountId, operationId, payload);
                this.isSold = false;
                contractStatus({ id: 'contract.purchase_sent', data: payload.price,
                    pendingStake: { accountId, currency, amount: payload.price } });
                // Exactly one HTTP purchase. Never invoke legacy retries or the
                // direct socket if the master receipt is missing or uncertain.
                let response, capture;
                try {
                    if (quote) {
                        try { quotePlan(); }
                        catch (error) {
                            if (!clearBotMasterUnsent(localStorage, record)) throw botMasterError('Master bot purchase state could not be cleared. Check the Deriv statement.');
                            throw error;
                        }
                    }
                    execution(api, accountId, 'request', contract_type, options.symbol);
                    capture = captureEarlyUpdates(api);
                    response = await send();
                } catch (error) {
                    // The transport exposes staleSignal only for an exact
                    // correlated no-purchase server reply. Unknown state stays locked.
                    if (quote && error?.staleSignal === true &&
                        !clearBotMasterUnsent(localStorage, record))
                        throw botMasterError('Master bot purchase state could not be cleared. Check the Deriv statement.');
                    throw error;
                } finally {
                    capture?.close();
                }
                const confirmed = recordBotMasterReceipt(localStorage, record, response?.buy);
                if (!running()) {
                    // A late receipt is evidence of a purchase, never a reason to restart.
                    this.reportReceipt(response.buy, contract_type, api, capture.frames);
                    return;
                }
                this.masterReceipt = confirmed;
                this.masterIdentity = identity;
                this.handlePurchaseSuccess(response, contract_type, api, capture.frames);
                void this.monitorMasterContract(api, confirmed, running);
            } catch (error) {
                throw botMasterError(error?.message || 'Master bot purchase not confirmed. Check the Deriv statement.');
            }
        }

        async monitorMasterContract(api, record, running) {
            // Server-owned buys may settle before the browser receives the
            // purchase ack. Explicit authenticated status reads recover that
            // event and remain read-only if any response is lost.
            const deadline = Date.now() + 120000;
            const active = () => running() && this.masterReceipt === record && this.contractId === record.contractId;
            try {
                while (active() && Date.now() < deadline) {
                    try {
                        const response = await statusRequest(api, record.contractId, () => active() && Date.now() < deadline);
                        if (active()) this.acceptOpenContract(response?.proposal_open_contract);
                    } catch { /* Only status reads can be repeated. */ }
                    if (active()) await sleep(3000);
                }
                if (this.masterReceipt === record && !this.$scope.stopped && api_base.is_running)
                    this.observer.emit('Error', botMasterError('Master bot contract settlement could not be verified. Check the Deriv statement.'));
            } catch {
                if (!this.$scope.stopped) this.observer.emit('Error', botMasterError('Master bot settlement is unresolved. Check the Deriv statement.'));
            }
        }

        reportReceipt(buy, type, owner, early) {
            if (!owner || owner.isAdminSimulation || isAdminTestActive()) return;
            const receipt = botReceipt(buy, this.accountInfo, this.tradeOptions, type);
            if (!receipt) return;
            this.botReceipt = receipt;
            this.receiptApi = owner;
            // Reporting is separate from the interpreter's run/stop listeners.
            // Never let a view error turn a confirmed buy into a retry.
            try {
                globalObserver.emit('bot.receipt', { receipt, engine: this, owner, early });
            } catch {
                console.warn('Bot Builder could not display the receipt. Check the Deriv statement.');
            }
        }

        handlePurchaseSuccess(response, contract_type, owner = api_base.api, early) {
            const { buy } = response;
            this.reportReceipt(buy, contract_type, owner, early);
            if (!owner?.isAdminSimulation && (owner !== api_base.api || this.$scope.stopped)) return;
            contractStatus({ id: 'contract.purchase_received', data: buy.transaction_id, buy });
            this.contractId = buy.contract_id;
            this.store.dispatch(purchaseSuccessful());
            if (this.is_proposal_subscription_required) this.renewProposalsOnPurchase();
            delayIndex = 0;
            log(LogTypes.PURCHASE, { transaction_id: buy.transaction_id });
            info({
                accountID: this.accountInfo.loginid,
                totalRuns: this.updateAndReturnTotalRuns(),
                transaction_ids: { buy: buy.transaction_id },
                contract_type,
                buy_price: buy.buy_price,
            });
        }

        // Install the lock before emitting status, since observers can re-enter purchase().
        purchaseDirect(contract_type) {
            const owner = api_base.api;
            const socket = owner?.connection;
            const account = this.accountInfo;
            const options = this.tradeOptions;
            const current = () => owner === api_base.api && owner?.connection === socket && socket?.readyState === 1 &&
                !owner.isAdminSimulation && !isAdminTestActive() && api_base.is_authorized && api_base.is_running &&
                !api_base.is_stopping && !this.$scope.stopped && !this.$scope.is_error_triggered && this.tradeOptions === options &&
                this.store.getState().scope === BEFORE_PURCHASE && account.loginid === api_base.account_id &&
                account.loginid === api_base.account_info?.loginid && account.currency === api_base.account_info?.currency &&
                localStorage.getItem('active_loginid') === account.loginid;
            const task = Promise.resolve().then(async () => {
                let sent = false;
                let confirmed = false;
                try {
                    const quote = this.is_proposal_subscription_required ? this.selectProposal(contract_type) : null;
                    if (this.is_proposal_subscription_required && (!quote?.id || !(Number(quote.askPrice) > 0)))
                        throw new Error('Missing proposal.');
                    const order = quote ? { buy: quote.id, price: quote.askPrice } : tradeOptionToBuy(contract_type, options);
                    if (!current()) throw new Error('Bot session changed.');
                    this.isSold = false;
                    contractStatus({ id: 'contract.purchase_sent', data: order.price,
                        pendingStake: quote || options.basis === 'stake' ? {
                            accountId: account.loginid, currency: account.currency, amount: Number(order.price),
                        } : undefined });
                    if (!current()) throw new Error('Bot session changed.');
                    sent = true;
                    // Elapsed time alone says nothing about execution. Keep the same
                    // buy in flight until its transport resolves or rejects.
                    execution(owner, account.loginid, 'request', contract_type, options.symbol);
                    const capture = captureEarlyUpdates(owner);
                    let reply;
                    try {
                        reply = await owner.send(order);
                    } finally {
                        capture.close();
                    }
                    if (reply?.error) throw reply;
                    const receipt = botReceipt(reply?.buy, account, options, contract_type);
                    if (!receipt) throw new Error('Invalid purchase confirmation.');
                    confirmed = true;
                    if (!current()) {
                        globalObserver.emit('bot.receipt', { receipt, owner, reportOnly: true, early: capture.frames });
                        throw new Error('Purchase confirmed after the session changed.');
                    }
                    this.handlePurchaseSuccess(reply, contract_type, owner, capture.frames);
                } catch (error) {
                    let message = 'Purchase unconfirmed. Check the Deriv statement before restarting. No automatic retry.';
                    if (!sent) message = 'Bot purchase was not sent. Check the account and proposal.';
                    else if (confirmed) message = 'Purchase confirmed. Check the Deriv statement before restarting.';
                    else if (['InsufficientBalance', 'PriceMoved', 'InvalidContractProposal', 'ContractBuyValidationError',
                        'OpenPositionLimitExceeded'].includes(error?.error?.code) && error.error.message)
                        message = error.error.message;
                    this.directPurchaseBlocked = Object.assign(new Error(message), { code: 'BotPurchaseBlocked' });
                    throw this.directPurchaseBlocked;
                }
            }).finally(() => { this.directPurchaseInFlight = null; });
            this.directPurchaseInFlight = task;
            return task;
        }

        // Simulated orders only. Never retry a live purchase on a different socket.
        purchaseLegacy(contract_type) {
            const owner = api_base.api;
            if (owner?.isAdminSimulation !== true) return Promise.reject(botMasterError('Simulation session changed.'));
            const onSuccess = response => this.handlePurchaseSuccess(response, contract_type, owner);

            if (this.is_proposal_subscription_required) {
                const { id, askPrice } = this.selectProposal(contract_type);

                const action = () => owner.send({ buy: id, price: askPrice });

                this.isSold = false;

                contractStatus({
                    id: 'contract.purchase_sent',
                    data: askPrice,
                });

                if (!this.options.timeMachineEnabled) {
                    return doUntilDone(action).then(onSuccess);
                }

                return recoverFromError(
                    action,
                    (errorCode, makeDelay) => {
                        // if disconnected no need to resubscription (handled by live-api)
                        if (errorCode !== 'DisconnectError') {
                            this.renewProposalsOnPurchase();
                        } else {
                            this.clearProposals();
                        }

                        const unsubscribe = this.store.subscribe(() => {
                            const { scope, proposalsReady } = this.store.getState();
                            if (scope === BEFORE_PURCHASE && proposalsReady) {
                                makeDelay().then(() => this.observer.emit('REVERT', 'before'));
                                unsubscribe();
                            }
                        });
                    },
                    ['PriceMoved', 'InvalidContractProposal'],
                    delayIndex++
                ).then(onSuccess);
            }
            const trade_option = tradeOptionToBuy(contract_type, this.tradeOptions);
            const action = () => owner.send(trade_option);

            this.isSold = false;

            contractStatus({
                id: 'contract.purchase_sent',
                data: this.tradeOptions.amount,
            });

            if (!this.options.timeMachineEnabled) {
                return doUntilDone(action).then(onSuccess);
            }

            return recoverFromError(
                action,
                (errorCode, makeDelay) => {
                    if (errorCode === 'DisconnectError') {
                        this.clearProposals();
                    }
                    const unsubscribe = this.store.subscribe(() => {
                        const { scope } = this.store.getState();
                        if (scope === BEFORE_PURCHASE) {
                            makeDelay().then(() => this.observer.emit('REVERT', 'before'));
                            unsubscribe();
                        }
                    });
                },
                ['PriceMoved', 'InvalidContractProposal'],
                delayIndex++
            ).then(onSuccess);
        }
        getPurchaseReference = () => purchase_reference;
        regeneratePurchaseReference = () => {
            purchase_reference = getUUID();
        };
    };

