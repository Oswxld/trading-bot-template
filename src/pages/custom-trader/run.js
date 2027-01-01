import { notifyTradingExecutionError } from '@/services/trading-execution-errors';
import { requestBulkApi } from '../bulk-trader/bulk-api-request';
import { tradingBudgetSnapshot } from '@/services/trading-request-budget';
import { acquireBulkRun, classifyBulkFailure, releaseBulkRun } from '../bulk-trader/bulk-request-safety';
import { mergeContractSettlement, initialSettlementCheckMs } from '../bulk-trader/bulk-contract-monitor';
import { createCustomSettlementObserver } from './settlement-observer';
import { makePendingBulkRecord } from '../bulk-trader/bulk-trade-records';
import { makeDirectBuy, makeProposal } from '../bulk-trader/bulk-dispatch';
import { contracts, initialLane, initialMetrics, needsDigit, pairs, recordResult, resetRecoveryLane, settleLane } from './rules.mjs';

import {sessionDeadline,sessionTimeReached} from './session-time-limit.mjs';
import { createCustomPublicFeed } from './public-tick-feed';
import { createCustomAnalysisWindow, CUSTOM_SAMPLE_SIZE } from './market-analysis-model';

let nextRequest = 100000000 + Math.floor(Math.random() * 10000000);
const TICK_STALL_MS = 8000;
const TICK_MAX_AGE_MS = 10000;
const FEED_RETRY_BASE_MS = 3000;
const FEED_RETRY_MAX_MS = 30000;

export function startCustomRun({ api, accountId, currency, config, identitySafe, simulated, publish, log, save, resolvePurchaseRoute, broadcasting = false }) {
    if (broadcasting && (simulated || !resolvePurchaseRoute)) throw Error('Broadcast route unavailable. No purchase sent.');
    if (!acquireBulkRun(accountId)) throw Error('Another trader is running on this account.');
    const lanes = Array.from({ length: config.concurrent ? Number(config.open) : 1 }, () => initialLane(config));
    const active = new Set();
    const confirmed = new Set();
    let cursor = 0, placed = 0, ticks = 0, digit = null, lastTick = null, metrics = initialMetrics;
    let stopping = '', paused = false, balance = null, subscriptionId, listener, watchdog, finished = false;
    let nextType = config.type;
    let balanceReady = false, feedWaiting = true, refreshing = false, feedRetries = 0;
    let nextRefreshAt = 0, lastEpoch = null;
    let publicFeed = null;
    let marketAnalysis = createCustomAnalysisWindow();
    const closePublicFeed = () => { publicFeed?.close(); publicFeed = null; };
    let feedStatus = 'Connecting to market ticks…';
    let available = 0;
    const sessionId = crypto.randomUUID();
    const startedAt = Date.now();
    const throttled = new Map();
    const elapsed = at => Math.max(0, Date.now() - at);
    const cooldown = () => {
        if (!throttled.size) return 0;
        const budget = tradingBudgetSnapshot();
        return Math.max(0, ...Array.from(throttled.values(), kind =>
            kind === 'settlement' ? budget.settlementWaitMs : budget.nextPurchaseWaitMs));
    };
    const deadline = sessionDeadline(config.minutes,Date.now());
    const timeReached = () => sessionTimeReached(deadline,Date.now());
    const request = (payload, canSend = identitySafe) => {
        const reqId = ++nextRequest;
        const kind = payload.buy ? 'buy' : payload.proposal ? 'proposal' : payload.proposal_open_contract ? 'settlement' : 'account/market';
        return requestBulkApi({api, payload, canSend, reqId, timeout:12000,
            onThrottle: remaining => {
                throttled.set(reqId,kind);
                log('API queue · '+kind+' · estimated wait '+Math.ceil(remaining/1000)+'s');
                update();
            },
        }).finally(() => {
            if (throttled.delete(reqId)) update();
        });
    };
    const settlements = createCustomSettlementObserver({ api, identitySafe, request });
    const stateFor = lane => ({
        contractType: !lane.recovering && config.alternate === 'every' ? nextType : lane.type,
        digit: lane.recovering ? config.recoveryDigit : config.digit,
        stake: lane.stake, recovering: lane.recovering,
    });
    const update = () => {
        const remaining = cooldown();
        publish({
        ...metrics, ticks, digit, balance, open: active.size,
        marketAnalysis: marketAnalysis.snapshot(stopping ? 'Stopped' : feedWaiting ? (ticks ? 'Reconnecting' : 'Connecting') : 'Live'),
        sessionId, tradeLimit: Number(config.limit), dispatched: placed, confirmed: confirmed.size,
        starting: !stopping && (!balanceReady || feedWaiting), stopping: Boolean(stopping) && !finished,
        next: stateFor(lanes[cursor]),
        // Presentation-only snapshot of the same cursor lane as next; never used for order execution.
        recoveryPreview: { recovering: lanes[cursor].recovering, attempts: lanes[cursor].attempts, cycle: lanes[cursor].cycle },
        paused, running: !finished, apiCooldownMs:remaining, queuedRequests:throttled.size,
        status: stopping || (paused ? 'Recovery paused' : throttled.size ?
            (remaining>0?'API cooldown · ~'+Math.ceil(remaining/1000)+'s':'API queue · awaiting capacity / confirmation') :
            feedWaiting ? feedStatus : !balanceReady ? (broadcasting ? 'Checking balance and broadcast…' : 'Verifying account balance…') : 'Running'),
        });
    };
    const finish = () => {
        if (!stopping || active.size || finished) return;
        finished = true;
        clearInterval(watchdog);
        settlements.dispose();
        listener?.unsubscribe();
        if (subscriptionId && identitySafe()) void api.send({ forget: subscriptionId }).catch(() => {});
        releaseBulkRun(accountId);
        update();
    };
    const stop = (reason = 'Stopped by user', executionError = false) => {
        if (executionError) notifyTradingExecutionError('Custom Trader', reason);
        if (!stopping) { stopping = reason; log(reason); }
        closePublicFeed();
        paused = false;
        update();
        finish();
    };
    const canBuy = () => !stopping && !paused && !timeReached() && identitySafe();

    async function trade(index, order, number) {
        const row = {...makePendingBulkRecord({
            localId: sessionId + ':' + number, number, symbol: config.market,
            contractType: contracts[order.contractType], prediction: needsDigit(order.contractType) ? order.digit : null,
        }), recovering: !!order.recovering};
        let record = row;
        let phase = 'proposal';
        let quoteSubscription, settled = false;
        try {
            const routeStart = broadcasting ? Date.now() : null;
            const details = { ...order, market: config.market, durationTicks: config.ticks, currency };
            let payload = simulated ? null : makeDirectBuy(details);
            let route, serverBuy;
            if (resolvePurchaseRoute) {
                if (simulated) throw Error('Server routing is unavailable in simulated sessions.');
                route = await resolvePurchaseRoute({ canSend: canBuy, canReceive: identitySafe });
                if (!canBuy() || !route || typeof route.isCurrent !== 'function' || !route.isCurrent() || !['direct', 'server'].includes(route.kind) || (broadcasting && route.kind !== 'server'))
                    throw Error('Master purchase route unavailable. No purchase sent.');
                if (route.kind === 'server') {
                    if (typeof route.prepare !== 'function') throw Error('Server master purchase route unavailable.');
                    const operationId = crypto.randomUUID();
                    serverBuy = route.prepare(payload, operationId);
                    if (typeof serverBuy !== 'function') throw Error('Server master purchase route unavailable.');
                    record = { ...record, operationId };
                }
            }
            if (simulated) {
                const quote = await request(makeProposal(details, true), canBuy);
                quoteSubscription = quote?.subscription?.id;
                const price = Number(quote?.proposal?.ask_price);
                if (!quote?.proposal?.id || !(price > 0 && price <= order.stake)) throw Error('Invalid purchase quote.');
                payload = { buy: quote.proposal.id, price };
            }
            phase = 'buy';
            record = { ...record, status: 'buying', price: order.stake };
            save(record);
            const buyRequestedAt = Date.now();
            const response = await (route?.kind === 'server' ? serverBuy() : request(payload, () => canBuy() && (!route || route.isCurrent())));
            const buyConfirmedAt = Date.now();
            const id = String(response?.buy?.contract_id ?? '');
            const price = Number(response?.buy?.buy_price);
            if (!/^\d+$/.test(id) || !Number.isSafeInteger(Number(id)) || Number(id) <= 0 || (route && !identitySafe()) || confirmed.has(id) || !(price > 0 && price <= order.stake)) {
                throw Error('Purchase confirmation could not be verified.');
            }
            confirmed.add(id);
            log('Order '+number+' · buy confirmation '+Math.max(0,buyConfirmedAt-buyRequestedAt)+'ms (includes API queue)' +
                (broadcasting ? ' · routing and preparation ' + Math.max(0, buyRequestedAt - routeStart) + 'ms' : ''));
            phase = 'settlement';
            record = { ...record, contractId: id, price, status: 'open' };
            save(record);
            const contract = await settlements.waitFor(id, initialSettlementCheckMs(config.market, config.ticks));
            {
                record = mergeContractSettlement(record, contract);
                save(record);
                available += record.payout + order.stake - price;
                metrics = recordResult(metrics, config, record.profit);
                log((record.status === 'won' ? 'WON' : 'LOST') + ' · ' + contracts[order.contractType] + (order.recovering ? ' · recovery' : '') + ' · P/L ' + record.profit + ' ' + currency + ' · settlement '+elapsed(buyConfirmedAt)+'ms after buy confirmation');
                const result = settleLane(config, lanes[index], record.profit);
                lanes[index] = result.lane;
                if (metrics.stop) stop(metrics.stop);
                else if (result.stop === 'Recovery paused' && !stopping) {
                    paused = true;
                    lanes[index] = resetRecoveryLane(config, lanes[index]);
                    log('Recovery paused. Resume starts this strategy sequence at its base stake.');
                } else if (result.stop) stop(result.stop);
                settled = true;
                return;
            }
        } catch (error) {
            const outcome = phase === 'settlement' ? { status: 'unconfirmed', requiresStatementCheck: true }
                : classifyBulkFailure(error, phase);
            if (outcome.status === 'skipped') available += order.stake;
            const reason = error?.message || 'Trading request failed.';
            try { save({ ...record, status: outcome.status, reason }); }
            catch { stop('Trade records could not be saved. Check the account statement.', true); }
            if (outcome.status !== 'skipped') stop(reason + (outcome.requiresStatementCheck ? ' Verify the account statement before resetting reports.' : ''), true);
            else log('Order ' + number + ' skipped before dispatch: ' + reason);
        } finally {
            if (quoteSubscription && identitySafe()) void api.send({ forget: quoteSubscription }).catch(() => {});
            active.delete(index);
            if (!active.size && placed >= Number(config.limit)) stop('Trade limit reached');
            update();
            finish();
            // Refill only after verified settlement. A lane is reserved before
            // dispatch, including while its purchase is queued or unconfirmed.
            if (settled) fillEligibleSlots();
        }
    }

    let lastActivity = Date.now();
    const onTick = tick => {
        if (stopping || finished || !identitySafe() || !tick || tick.symbol !== config.market) return;
        const epoch = Number(tick.epoch);
        const quote = Number(tick.quote);
        const now = Date.now();
        // Never use a cached or out-of-order quote as an execution trigger.
        if (tick.epoch == null || tick.quote == null || !Number.isFinite(epoch) || epoch <= 0 ||
            !Number.isFinite(quote) || Math.abs(now - epoch * 1000) > TICK_MAX_AGE_MS ||
            (lastEpoch !== null && epoch < lastEpoch)) return;
        const fingerprint = String(epoch) + ':' + tick.quote;
        if (lastTick === fingerprint) return;
        lastTick = fingerprint;
        lastEpoch = epoch;
        lastActivity = now;
        if (feedWaiting) {
            feedWaiting = false;
            feedRetries = 0;
            log('Live market ticks available · ' + config.market + (ticks===0?' · first tick '+elapsed(startedAt)+'ms after Run':''));
        }
        ticks++;
        marketAnalysis.receive(tick);
        const precision = Number(tick.pip_size);
        digit = tick.pip_size != null && Number.isInteger(precision) && precision >= 0 && precision <= 12
            ? String(Number(tick.quote).toFixed(precision)).slice(-1) : null;
        update();
        fillEligibleSlots();
    };

    function fillEligibleSlots() {
        // Bound each pass by the configured number of lanes. The shared API
        // gate still controls wire dispatch; never bypass broker backoff.
        for (let attempt = 0; attempt < lanes.length; attempt++) {
            if (!dispatchNext()) break;
        }
    }

    function dispatchNext() {
        if (finished || stopping) return;
        if (timeReached()) { stop('Session duration reached'); return; }
        // Verify the market once at startup; later orders do not depend on a
        // new quote. The independent display feed can reconnect without
        // delaying a verified outcome-driven strategy.
        if (!balanceReady || ticks === 0 || !canBuy() || placed >= Number(config.limit)) return;
        const index = lanes.findIndex((_, offset) => !active.has((cursor + offset) % lanes.length));
        if (index < 0) return;
        const laneIndex = (cursor + index) % lanes.length;
        const order = stateFor(lanes[laneIndex]);
        if (!Number.isFinite(order.stake) || !(order.stake > 0) || (config.maxStake && order.stake > Number(config.maxStake))) {
            stop('Maximum stake reached');
            return;
        }
        if (order.stake > available + 1e-8) {
            if (!active.size) stop('Available balance is below the next stake', true);
            return;
        }
        available -= order.stake;
        cursor = (laneIndex + 1) % lanes.length;
        if (!order.recovering && config.alternate === 'every') nextType = pairs[nextType];
        active.add(laneIndex);
        const orderNumber = ++placed;
        update();
        void trade(laneIndex, order, orderNumber);
        return true;
    }

    // A tick subscription is safe to retry; a purchase request is not.
    // Keep the same run, lanes, limits, records and settlement monitoring.
    const canRefresh = () => (balanceReady || !simulated) && !finished && !stopping && !timeReached() && identitySafe();
    const forgetFeed = id => {
        if (id && identitySafe()) void api.send({ forget: id }).catch(() => {});
    };
    async function refreshFeed() {
        if (refreshing || !canRefresh() || placed >= Number(config.limit)) return;
        refreshing = true;
        feedWaiting = true;
        feedStatus = subscriptionId || publicFeed || feedRetries ? 'Reconnecting to live market ticks…' : 'Connecting to live market ticks…';
        const previous = subscriptionId;
        subscriptionId = undefined;
        listener?.unsubscribe();
        listener = undefined;
        forgetFeed(previous);
        closePublicFeed();
        marketAnalysis = createCustomAnalysisWindow();
        const analysis = marketAnalysis;
        if (previous) log('Market feed stalled; refreshing live ticks · ' + config.market);
        update();
        try {
            if (!simulated) {
                // Market data has its own read-only socket; purchases and account checks
                // remain on the original authenticated connection. Never use this feed for simulation.
                const current = createCustomPublicFeed(config.market, tick => {
                    if (publicFeed === current && canRefresh()) onTick(tick);
                });
                publicFeed = current;
                await current.start();
                if (publicFeed !== current || !canRefresh()) { current.close(); return; }
                nextRefreshAt = Date.now() + TICK_STALL_MS;
                void current.history(CUSTOM_SAMPLE_SIZE).then(history => {
                    if (publicFeed !== current || !canRefresh() || marketAnalysis !== analysis) return;
                    analysis.hydrate(history); update();
                }).catch(() => {});
                update();
                return;
            }
            const feed = await request({ ticks: config.market, subscribe: 1 }, canRefresh);
            const id = feed?.subscription?.id;
            if (!id) throw Error('Could not subscribe to market ticks.');
            if (!canRefresh()) { forgetFeed(id); return; }
            subscriptionId = id;
            listener = api.onMessage().subscribe(event => {
                const message = event?.data || event;
                if (subscriptionId === id && message?.subscription?.id === id) onTick(message.tick);
            });
            nextRefreshAt = Date.now() + TICK_STALL_MS;
            // The first reply may be cached. Only onTick can mark the feed live.
            if (feed?.tick) onTick(feed.tick);
            void request({ticks_history:config.market,count:CUSTOM_SAMPLE_SIZE,end:'latest',style:'ticks'},canRefresh).then(history => {
                if (!canRefresh() || subscriptionId !== id || marketAnalysis !== analysis || history.subscription) return;
                analysis.hydrate(history); update();
            }).catch(() => {});
            update();
        } catch (error) {
            if (!canRefresh()) return;
            listener?.unsubscribe();
            listener = undefined;
            forgetFeed(subscriptionId);
            subscriptionId = undefined;
            closePublicFeed();
            feedRetries++;
            const delay = Math.min(FEED_RETRY_MAX_MS, FEED_RETRY_BASE_MS * 2 ** Math.min(feedRetries - 1, 4));
            nextRefreshAt = Date.now() + delay;
            feedStatus = 'Waiting for live market ticks · retrying in ' + Math.ceil(delay / 1000) + 's';
            log('Market feed unavailable; retrying in ' + Math.ceil(delay / 1000) + 's · ' + (error?.message || 'Subscription failed'));
            update();
        } finally {
            refreshing = false;
        }
    }

    watchdog = setInterval(() => {
        if (stopping || finished) return;
        if (throttled.size) update();
        if (timeReached()) stop('Session duration reached');
        else if (!identitySafe()) stop('Selected account or connection changed', true);
        else if ((balanceReady || !simulated) && !refreshing && placed < Number(config.limit) &&
            Date.now() >= nextRefreshAt && (feedWaiting || Date.now() - lastActivity >= TICK_STALL_MS)) {
            void refreshFeed();
        }
    }, 1000);
    update();
    // Begin connecting immediately on Run, in parallel with account balance verification.
    if (!simulated) void refreshFeed();
    void (async () => {
        try {
            // Overlap read-only discovery with balance and market startup. No
            // operation is prepared here. Each trade resolves its own guards.
            const startup = async () => {
                const route = await resolvePurchaseRoute({ canSend: canBuy, canReceive: identitySafe });
                if (route?.kind !== 'server' || !route.isCurrent()) throw Error('Broadcast route unavailable. No purchase sent.');
                log('Broadcast route verified ' + elapsed(startedAt) + 'ms after Run');
            };
            const walletRequest = request({ balance: 1 }, canBuy);
            const response = broadcasting ? (await Promise.all([walletRequest, startup()]))[0] : await walletRequest;
            const wallet = response?.balance;
            const walletId = wallet?.loginid || wallet?.account_id;
            balance = Number(wallet?.balance);
            if (wallet?.currency !== currency || (walletId && walletId !== accountId) || !Number.isFinite(balance) || balance < Number(config.stake)) {
                throw Error('The selected account balance could not cover the starting stake.');
            }
            available = balance;
            if (!canBuy()) return;
            balanceReady = true;
            const verified = broadcasting ? 'balance and broadcast ready' : 'balance verified';
            log('Run started on ' + accountId + ' · market ' + config.market + ' · ' + verified + ' '+elapsed(startedAt)+'ms after Run');
            if (simulated) await refreshFeed();
            else { update(); fillEligibleSlots(); }
        } catch (error) {
            stop(timeReached() ? 'Session duration reached' : error?.message || 'Could not start trading.', !timeReached());
        }
    })();
    return { stop, resume: () => { if (paused && !stopping) { if(timeReached()){stop('Session duration reached');return;} paused = false; log('Run resumed'); update(); fillEligibleSlots(); } } };
}
