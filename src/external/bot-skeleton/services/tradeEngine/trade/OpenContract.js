import { missingReportSpots, openSpotClock, reportSpots } from '@/stores/bot-report-spots';
import { matchBotContract } from './bot-receipt';
import { getRoundedNumber } from '@/components/shared';
import { api_base } from '../../api/api-base';
import { contract as broadcastContract, contractStatus } from '../utils/broadcast';
import { openContractReceived, sell } from './state/actions';
import { botMasterError, clearBotMasterSettlement, matchesBotMasterContract, isBotMasterSettlement } from './bot-master-routing.mjs';

export default Engine =>
    class OpenContract extends Engine {
        observeOpenContract() {
            if (!api_base.api) return;
            const api = api_base.api;
            const subscription = api.onMessage().subscribe(({ data }) => {
                if (api !== api_base.api || data?.error) return;
                if (data.msg_type === 'proposal_open_contract') {
                    this.acceptOpenContract(data.proposal_open_contract);
                }
            });
            api_base.pushSubscription(subscription);
        }

        acceptOpenContract(contract, recoveredSpots) {
            if (!contract || !this.expectedContractId(contract.contract_id)) return;
            if (this.botReceipt && (this.receiptApi !== api_base.api || this.$scope.stopped ||
                this.botReceipt.accountID !== api_base.account_id ||
                this.botReceipt.accountID !== localStorage.getItem('active_loginid'))) return;
            if (this.botReceipt && !this.masterReceipt) {
                contract = matchBotContract(this.botReceipt, contract);
                if (!contract) return;
            }
            if (this.masterReceipt) {
                if (!this.masterIdentity?.() || this.$scope.stopped ||
                    !matchesBotMasterContract(this.masterReceipt, contract)) return;
                if ([true, 1, '1'].includes(contract.is_sold)) {
                    if (!isBotMasterSettlement(this.masterReceipt, contract)) return;
                    try {
                        if (!clearBotMasterSettlement(localStorage, this.masterReceipt, contract))
                            throw botMasterError('Master bot settlement storage unavailable. Check the Deriv statement.');
                    } catch {
                        this.observer.emit('Error', botMasterError('Master bot settlement storage unavailable. Check the Deriv statement.'));
                        return;
                    }
                    this.masterReceipt = null;
                    this.masterIdentity = null;
                } else if (![false, 0, '0'].includes(contract.is_sold)) return;
            }
            // The closing frame can omit the entry already seen on an open
            // tick. Only carry it across updates of the same verified receipt.
            const prior = this.data.contract;
            const sameBuy = this.botReceipt && prior?.transaction_ids?.buy != null &&
                this.expectedContractId(prior.contract_id) &&
                String(prior.transaction_ids.buy) === String(this.botReceipt.transaction_ids.buy);
            const open = [false, 0, '0'].includes(contract.is_sold);
            const clock = openSpotClock(contract.current_spot_time, sameBuy ? prior.current_spot_time : undefined);
            if (open && clock.stale) return;
            const spots = reportSpots(contract, sameBuy ? {
                entry_spot: prior.entry_spot, entry_spot_time: prior.entry_spot_time,
            } : undefined);
            const details = recoveredSpots ? missingReportSpots(spots, recoveredSpots) ?? spots : spots;
            // Only the Blockly snapshot needs the aliases. Keep broker events
            // and accounting on the original, validated settlement.
            this.data.contract = { ...contract, ...details, ...(open && { current_spot_time: clock.time }) };
            this.setContractFlags(this.data.contract);
            // The broker may encode the open flag as a string.
            if (this.masterReceipt) this.isSold = false;

            broadcastContract({ accountID: api_base.account_info.loginid, ...contract });

            if (this.isSold) {
                this.contractId = '';
                this.botReceipt = null;
                this.receiptApi = null;
                clearTimeout(this.transaction_recovery_timeout);
                this.updateTotals(contract);
                contractStatus({ id: 'contract.sold', data: contract.transaction_ids.sell, contract });
                if (this.afterPromise) this.afterPromise();
                this.store.dispatch(sell());
            } else {
                this.store.dispatch(openContractReceived());
            }
        }

        waitForAfter() {
            return new Promise(resolve => {
                this.afterPromise = resolve;
            });
        }

        setContractFlags(contract) {
            const { is_expired, is_valid_to_sell, is_sold, entry_tick } = contract;

            this.isSold = Boolean(is_sold);
            this.isSellAvailable = !this.isSold && Boolean(is_valid_to_sell);
            this.isExpired = Boolean(is_expired);
            this.hasEntryTick = entry_tick != null;
        }

        expectedContractId(contractId) {
            return this.contractId && String(contractId) === String(this.contractId);
        }

        getSellPrice() {
            const { bid_price: bidPrice, buy_price: buyPrice, currency } = this.data.contract;
            return getRoundedNumber(Number(bidPrice) - Number(buyPrice), currency);
        }
    };

