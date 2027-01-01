import { applyMiddleware, createStore } from 'redux';
import { thunk } from 'redux-thunk';
import { getLocalizedErrorMessage } from '@/constants/backend-error-messages';
import { createError } from '../../../utils/error';
import { observer as globalObserver } from '../../../utils/observer';
import { api_base } from '../../api/api-base';
import { checkBlocksForProposalRequest, doUntilDone } from '../utils/helpers';
import { expectInitArg } from '../utils/sanitize';
import { proposalsReady, start } from './state/actions';
import * as constants from './state/constants';
import rootReducer from './state/reducers';
import Balance from './Balance';
import OpenContract from './OpenContract';
import Proposal from './Proposal';
import Purchase from './Purchase';
import Sell from './Sell';
import Ticks from './Ticks';
import Total from './Total';

const watchBefore = store =>
    watchScope({
        store,
        stopScope: constants.DURING_PURCHASE,
        passScope: constants.BEFORE_PURCHASE,
        passFlag: 'proposalsReady',
    });

const watchDuring = (store, masterRouted = false) =>
    watchScope({
        store,
        stopScope: constants.STOP,
        passScope: constants.DURING_PURCHASE,
        passFlag: 'openContract',
        masterRouted,
    });

/*
 * Each interpreter owns its own Redux trading store. A single module-global
 * previous tick meant that the first store processing an epoch would consume
 * it for EVERY other store, leaving a newly started Martingale waiting forever
 * for a buy signal when an older interpreter/listener was still attached.
 * Track the last processed tick per store, not across separate bot sessions.
 */
const previousTickForStore = new WeakMap();
const watchScope = ({ store, stopScope, passScope, passFlag, masterRouted = false }) => {
    // in case watch is called after stop is fired
    if (store.getState().scope === stopScope) {
        return Promise.resolve(false);
    }
    return new Promise(resolve => {
        const unsubscribe = store.subscribe(() => {
            const newState = store.getState();

            // A terminal status read may be the final message. Acknowledge
            // settlement without waiting for an unrelated market tick.
            // Entry signals still require the normal before-purchase checks.
            if ((stopScope === constants.STOP || api_base.api?.isAdminSimulation || masterRouted) && newState.scope === stopScope) {
                unsubscribe();
                resolve(false);
                return;
            }

            const previousTick = previousTickForStore.get(store);
            if (newState.newTick === previousTick) return;
            previousTickForStore.set(store, newState.newTick);

            if (newState.scope === passScope && newState[passFlag]) {
                unsubscribe();
                resolve(true);
            }

            if (newState.scope === stopScope) {
                unsubscribe();
                resolve(false);
            }
        });
    });
};

export default class TradeEngine extends Balance(Purchase(Sell(OpenContract(Proposal(Ticks(Total(class {}))))))) {
    constructor($scope) {
        super();
        this.observedApi = api_base.api;
        this.observer = $scope.observer;
        this.$scope = $scope;
        this.observe();
        this.data = {
            contract: {},
            proposals: [],
        };
        this.subscription_id_for_accumulators = null;
        this.is_proposal_requested_for_accumulators = false;
        this.store = createStore(rootReducer, applyMiddleware(thunk));
    }

    init(...args) {
        const [token, options] = expectInitArg(args);
        const { symbol } = options;

        this.initArgs = args;
        this.options = options;
        this.startPromise = this.loginAndGetBalance(token);

        if (!this.checkTicksPromiseExists()) this.watchTicks(symbol);
    }

    start(tradeOptions) {
        if (!this.options) {
            throw createError('NotInitialized', getLocalizedErrorMessage('NotInitialized'));
        }

        globalObserver.emit('bot.running');

        const validated_trade_options = this.validateTradeOptions(tradeOptions);

        this.tradeOptions = { ...validated_trade_options, symbol: this.options.symbol };
        this.store.dispatch(start());
        this.checkLimits(validated_trade_options);

        this.makeDirectPurchaseDecision();
    }

    loginAndGetBalance(token) {
        if (this.token === token) {
            return Promise.resolve();
        }
        // for strategies using total runs, GetTotalRuns function is trying to get loginid and it gets called before Proposals calls.
        // the below required loginid to be set in Proposal calls where loginAndGetBalance gets resolved.
        // Earlier this used to happen as soon as we get ticks_history response and by the time GetTotalRuns gets called we have required info.
        this.accountInfo = api_base.account_info;
        this.token = api_base.token;
        return new Promise(resolve => {
            // Try to recover from a situation where API doesn't give us a correct response on
            // "proposal_open_contract" which would make the bot run forever. When there's a "sell"
            // event, wait a couple seconds for the API to give us the correct "proposal_open_contract"
            // response, if there's none after x seconds. Send an explicit request, which _should_
            // solve the issue. This is a backup!
            const subscription = api_base.api.onMessage().subscribe(({ data }) => {
                // The live account report handles sell hints by confirmed receipt ID
                // even when the first open-contract frame never arrived.
                if (api_base.api?.isAdminSimulation && data.msg_type === 'transaction' && data.transaction?.action === 'sell') {
                    this.transaction_recovery_timeout = setTimeout(() => {
                        const { contract } = this.data;
                        const is_same_contract = contract.contract_id === data.transaction.contract_id;
                        const is_open_contract = contract.status === 'open';
                        if (is_same_contract && is_open_contract) {
                            doUntilDone(() => {
                                api_base.api.send({ proposal_open_contract: 1, contract_id: contract.contract_id });
                            }, ['PriceMoved']);
                        }
                    }, 1500);
                }
                resolve();
            });
            api_base.pushSubscription(subscription);
        });
    }

    observe() {
        this.observeOpenContract();
        this.observeBalance();
        this.observeProposals();
    }

    watch(watchName) {
        const pending = watchName === 'before'
            ? watchBefore(this.store)
            : watchDuring(this.store, Boolean(this.masterReceipt));

        if (watchName !== 'before' || !api_base.api?.isAdminSimulation) return pending;

        // If a previous run's cleanup or a simulated reconnection removed
        // the tick subscription, the interpreter used to wait for a buy
        // signal forever. Only in local Admin Test Mode, detect a genuinely
        // idle feed and reattach the EXISTING price-driven purchase logic.
        // Never manufacture a buy, bypass Blockly conditions, or alter the
        // live Deriv API path.
        let previousEpoch = this.store.getState().newTick;
        let recovering = false;
        const recoveryTimer = setInterval(() => {
            if (this.$scope.stopped) {
                clearInterval(recoveryTimer);
                return;
            }
            const state = this.store.getState();
            if (state.newTick !== previousEpoch) {
                previousEpoch = state.newTick;
                return;
            }
            if (state.scope !== constants.BEFORE_PURCHASE ||
                recovering || !this.symbol || !api_base.api?.isAdminSimulation ||
                api_base.api.connection?.readyState !== 1) {
                return;
            }
            recovering = true;
            const ticksService = this.$scope.ticksService;
            ticksService.observe();
            void ticksService.requestTicks({ symbol: this.symbol, style: 'ticks' })
                .catch(error => globalObserver.emit('Error', error))
                .finally(() => { recovering = false; });
        }, 4000);

        return pending.finally(() => clearInterval(recoveryTimer));
    }

    makeDirectPurchaseDecision() {
        const { has_payout_block, is_basis_payout } = checkBlocksForProposalRequest();
        this.is_proposal_subscription_required = has_payout_block || is_basis_payout;

        if (this.is_proposal_subscription_required) {
            this.makeProposals({ ...this.options, ...this.tradeOptions });
            this.checkProposalReady();
        } else {
            this.store.dispatch(proposalsReady());
        }
    }
}

