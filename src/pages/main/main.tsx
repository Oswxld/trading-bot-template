import React, { lazy, Suspense, useEffect, useState } from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { useLocation, useNavigate } from 'react-router-dom';
import ChunkLoader from '@/components/loader/chunk-loader';
import { generateOAuthURL } from '@/components/shared';
import DesktopWrapper from '@/components/shared_ui/desktop-wrapper';
import Dialog from '@/components/shared_ui/dialog';
import MobileWrapper from '@/components/shared_ui/mobile-wrapper';
import Tabs from '@/components/shared_ui/tabs/tabs';
import TradeTypeConfirmationModal from '@/components/trade-type-confirmation-modal';
import TradingViewModal from '@/components/trading-view-chart/trading-view-modal';
import { DBOT_TABS, TAB_HASHES } from '@/constants/bot-contents';
import { api_base, updateWorkspaceName } from '@/external/bot-skeleton';
import { CONNECTION_STATUS } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { isDbotRTL } from '@/external/bot-skeleton/utils/workspace';
import { useApiBase } from '@/hooks/useApiBase';
import AnalysisPaywall from '@/features/digit-analyzer/components/analysis-paywall';
import { useStore } from '@/hooks/useStore';
import {
    disableUrlParameterApplication,
    enableUrlParameterApplication,
    setupTradeTypeChangeListener,
} from '@/utils/blockly-url-param-handler';
import {
    checkAndShowTradeTypeModal,
    getModalState,
    handleTradeTypeCancel,
    handleTradeTypeConfirm,
    resetUrlParamProcessing,
    setModalStateChangeCallback,
} from '@/utils/trade-type-modal-handler';
import {
    LabelPairedChartLineCaptionRegularIcon,
    LabelPairedObjectsColumnCaptionRegularIcon,
    LabelPairedPuzzlePieceTwoCaptionBoldIcon,
} from '@deriv/quill-icons/LabelPaired';
import { LegacyGuide1pxIcon } from '@deriv/quill-icons/Legacy';
import { Localize, localize } from '@deriv-com/translations';
import { useDevice } from '@deriv-com/ui';
import BulkTraderErrorBoundary from '../bulk-trader/bulk-trader-error-boundary';
import RunPanel from '../../components/run-panel';
import ChartModal from '../chart/chart-modal';
import Dashboard from '../dashboard';
import RunStrategy from '../dashboard/run-strategy';
import './main.scss';

const ChartWrapper = lazy(() => import('../chart/chart-wrapper'));
const DigitAnalyzer = lazy(() => import('../../features/digit-analyzer'));
const BulkTrader = lazy(() => import('../bulk-trader/bulk-trader'));
const CustomTrader = lazy(() => import('../custom-trader/custom-trader'));
const ManualTrader = lazy(() => import('../manual-trader/manual-trader'));
const CopyTrading = lazy(() => import('../copy-trading/copy-trading'));
const TradingBots = lazy(() => import('../trading-bots'));

const MatchHunter = lazy(() => import('../match-hunter/match-hunter'));
const Signals = lazy(() => import('../signals/signals'));
const Tutorial = lazy(() => import('../tutorials'));
const CommunityHub = lazy(() => import('../community/community-hub'));

const AppWrapper = observer(() => {
    const { connectionStatus, isAuthorized, activeLoginid } = useApiBase();
    const { dashboard, load_modal, run_panel, quick_strategy, summary_card, blockly_store } = useStore();
    const { is_loading } = blockly_store;
    const {
        active_tab,
        active_tour,
        is_chart_modal_visible,
        is_trading_view_modal_visible,
        setActiveTab,
        setWebSocketState,
        setActiveTour,
        setTourDialogVisibility,
    } = dashboard;
    const { dashboard_strategies } = load_modal;
    const {
        is_dialog_open,
        is_drawer_open,
        dialog_options,
        onCancelButtonClick,
        onCloseDialog,
        onOkButtonClick,
        stopBot,
    } = run_panel;
    const { is_open } = quick_strategy;
    const { cancel_button_text, ok_button_text, title, message, dismissable, is_closed_on_cancel } = dialog_options as {
        [key: string]: string;
    };
    const { clear } = summary_card;
    const { DASHBOARD, BOT_BUILDER } = DBOT_TABS;
    const previousHash = React.useRef<string | null>(null);
    const hash = TAB_HASHES;
    const { isDesktop } = useDevice();
    const location = useLocation();
    const navigate = useNavigate();
    const tabsNavigationRef = React.useRef<HTMLDivElement>(null);
    const [canScrollTabsLeft, setCanScrollTabsLeft] = useState(false);
    const [canScrollTabsRight, setCanScrollTabsRight] = useState(false);

    // Trade type modal state
    const [tradeTypeModalState, setTradeTypeModalState] = useState(getModalState());

    /**
     * Helper function to get modal props with enhanced type safety and clear documentation
     *
     * Props serve distinct purposes:
     * - current_trade_type: Technical identifier for API/internal use (format: "category/type")
     * - current_trade_type_display_name: Human-readable name for UI display
     *
     * This separation ensures proper data flow between technical systems and user interface
     */
    const getTradeTypeModalProps = () => {
        const { tradeTypeData } = tradeTypeModalState;

        return {
            is_visible: tradeTypeModalState.isVisible,
            trade_type_display_name: tradeTypeData?.displayName || '',

            // Technical identifier for internal/API use (e.g., "callput/callput")
            // Used by backend systems and technical integrations
            current_trade_type: tradeTypeData?.currentTradeType
                ? `${tradeTypeData.currentTradeType.tradeTypeCategory}/${tradeTypeData.currentTradeType.tradeType}`
                : 'N/A',

            // Human-readable display name for UI (e.g., "Rise/Fall")
            // Used for user-facing text and modal content
            current_trade_type_display_name: tradeTypeData?.currentTradeTypeDisplayName || 'N/A',

            onConfirm: handleTradeTypeConfirm,
            onCancel: handleTradeTypeCancel,
        };
    };

    // Set up modal state change listener
    React.useEffect(() => {
        setModalStateChangeCallback(new_state => {
            setTradeTypeModalState(new_state);
        });
    }, [is_loading]);

    // Reset URL parameter processing when location changes
    React.useEffect(() => {
        resetUrlParamProcessing();
    }, [location.search]);

    // Show navigation arrows only when the mobile tab strip actually overflows.
    // Unlike the old IntersectionObserver shadows, these track horizontal scrolling.
    React.useEffect(() => {
        if (isDesktop) return;

        const scroller = tabsNavigationRef.current?.querySelector<HTMLElement>('.dc-tabs__list--main__tabs');
        if (!scroller) return;

        const updateArrows = () => {
            const maxScroll = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
            setCanScrollTabsLeft(maxScroll > 2 && scroller.scrollLeft > 2);
            setCanScrollTabsRight(maxScroll > 2 && scroller.scrollLeft < maxScroll - 2);
        };

        const frame = window.requestAnimationFrame(updateArrows);
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateArrows);
        observer?.observe(scroller);
        scroller.addEventListener('scroll', updateArrows, { passive: true });
        window.addEventListener('resize', updateArrows);

        return () => {
            window.cancelAnimationFrame(frame);
            observer?.disconnect();
            scroller.removeEventListener('scroll', updateArrows);
            window.removeEventListener('resize', updateArrows);
        };
    }, [isDesktop]);

    const scrollTabs = (direction: -1 | 1) => {
        const scroller = tabsNavigationRef.current?.querySelector<HTMLElement>('.dc-tabs__list--main__tabs');
        if (!scroller) return;
        scroller.scrollBy({
            left: direction * Math.max(140, Math.round(scroller.clientWidth * 0.7)),
            behavior: 'smooth',
        });
    };

    React.useEffect(() => {
        if (connectionStatus !== CONNECTION_STATUS.OPENED) {
            const is_bot_running = document.getElementById('db-animation__stop-button') !== null;
            if (is_bot_running) {
                clear();
                stopBot();
                api_base.setIsRunning(false);
                setWebSocketState(false);
            }
        }
    }, [clear, connectionStatus, setWebSocketState, stopBot]);

    React.useEffect(() => {
        let pollTimeoutId: ReturnType<typeof setTimeout> | null = null;

        // Handle URL trade type parameters when switching to Bot Builder tab
        if (active_tab === BOT_BUILDER) {
            // Use requestAnimationFrame to ensure Blockly workspace is fully initialized
            requestAnimationFrame(() => {
                // Disable automatic URL parameter application to prevent changes before modal
                disableUrlParameterApplication();

                // Set up listener for manual trade type changes (only once)
                setupTradeTypeChangeListener();

                // Create unified handler for both immediate and delayed execution
                const handleTradeTypeModal = () => {
                    checkAndShowTradeTypeModal(
                        // onConfirm: Changes are now handled by the modal component
                        () => {
                            // Re-enable URL parameter application for future parameters
                            enableUrlParameterApplication();
                        },
                        // onCancel: URL parameter removal is now handled by the modal component
                        () => {}
                    );
                };

                // Wait for Blockly to finish loading before checking for URL parameters
                if (!blockly_store.is_loading) {
                    // Blockly is loaded, but add longer delay to ensure workspace is fully initialized
                    // and trade type fields are populated
                    setTimeout(() => {
                        handleTradeTypeModal();
                    }, 500);
                } else {
                    // Blockly is still loading, wait for it to finish with optimized polling
                    let pollAttempts = 0;
                    const maxPollAttempts = 10; // Maximum 5 seconds (10 * 500ms) - optimized performance

                    const checkBlocklyLoaded = () => {
                        if (!blockly_store.is_loading) {
                            handleTradeTypeModal();
                            return; // Exit polling once loaded
                        }

                        if (pollAttempts < maxPollAttempts) {
                            pollAttempts++;
                            // Use 500ms intervals for better performance (5x improvement from 100ms)
                            pollTimeoutId = setTimeout(checkBlocklyLoaded, 500);
                        } else {
                            console.warn(
                                'Blockly loading timeout after 5 seconds - proceeding without URL parameter check'
                            );
                        }
                    };

                    checkBlocklyLoaded();
                }
            });
        }

        // Cleanup function to prevent memory leaks
        return () => {
            if (pollTimeoutId) {
                clearTimeout(pollTimeoutId);
                pollTimeoutId = null;
            }
        };
    }, [active_tab, is_loading]);

    React.useEffect(() => {
        // Run on mount and when active tab changes

        if (is_open) {
            setTourDialogVisibility(false);
        }
        // On a real hash change (including browser back/forward), the URL is
        // authoritative. On a tab click the hash is unchanged until the store
        // changes; in that case reflect the store back into the URL.
        const hashChanged = previousHash.current !== location.hash;
        previousHash.current = location.hash;
        const requested = hash.indexOf(location.hash.slice(1));
        const target = hashChanged && requested >= 0 ? requested : active_tab;
        if (target !== active_tab) setActiveTab(target);
        const targetHash = '#' + (hash[target] || hash[0]);
        if (location.hash !== targetHash) {
            navigate(`${location.search}${targetHash}`, { replace: hashChanged });
        }
        if (active_tour !== '') {
            setActiveTour('');
        }

        // Prevent scrolling when tutorial tab is active (only on mobile)
        const mainElement = document.querySelector('.main__container');
        if (active_tab === DBOT_TABS.TUTORIAL && !isDesktop) {
            document.body.style.overflow = 'hidden';
            if (mainElement instanceof HTMLElement) {
                mainElement.classList.add('no-scroll');
            }
        } else {
            document.body.style.overflow = '';
            if (mainElement instanceof HTMLElement) {
                mainElement.classList.remove('no-scroll');
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active_tab, location.hash]);

    React.useEffect(() => {
        const trashcan_init_id = setTimeout(() => {
            if (active_tab === BOT_BUILDER && Blockly?.derivWorkspace?.trashcan) {
                const trashcanY = window.innerHeight - 250;
                let trashcanX;
                if (is_drawer_open) {
                    trashcanX = isDbotRTL() ? 380 : window.innerWidth - 460;
                } else {
                    trashcanX = isDbotRTL() ? 20 : window.innerWidth - 100;
                }
                Blockly?.derivWorkspace?.trashcan?.setTrashcanPosition(trashcanX, trashcanY);
            }
        }, 100);

        return () => {
            clearTimeout(trashcan_init_id); // Clear the timeout on unmount
        };
        //eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active_tab, is_drawer_open]);

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout>;
        if (dashboard_strategies.length > 0) {
            // Needed to pass this to the Callback Queue as on tab changes
            // document title getting override by 'Bot | Deriv' only
            timer = setTimeout(() => {
                updateWorkspaceName();
            });
        }
        return () => {
            if (timer) clearTimeout(timer);
        };
    }, [dashboard_strategies, active_tab]);

    const handleTabChange = React.useCallback(
        (tab_index: number) => setActiveTab(tab_index),
        [setActiveTab]
    );

    // Scroll only the navigation strip, including deep links and restored tabs.
    // Avoid scrollIntoView moving the trading workspace or the browser viewport.
    React.useEffect(() => {
        const frame = window.requestAnimationFrame(() => {
            const scroller = tabsNavigationRef.current?.querySelector<HTMLElement>('.dc-tabs__list--main__tabs');
            const tab = scroller?.querySelector<HTMLElement>('.dc-tabs__active--main__tabs');
            if (!scroller || !tab) return;
            const bounds = scroller.getBoundingClientRect();
            const item = tab.getBoundingClientRect();
            if (item.left < bounds.left + 32 || item.right > bounds.right - 32) {
                const delta = item.left + item.width / 2 - (bounds.left + bounds.width / 2);
                scroller.scrollBy({ left: delta, behavior: 'auto' });
            }
        });
        return () => window.cancelAnimationFrame(frame);
    }, [active_tab, isDesktop]);

    // [AI]
    const handleLoginGeneration = async () => {
        const oauthUrl = await generateOAuthURL();
        if (oauthUrl) {
            window.location.replace(oauthUrl);
        } else {
            console.error('Failed to generate OAuth URL');
        }
    };
    // [/AI]
    return (
        <React.Fragment>
            <div className={classNames('main', { 'main--custom-trader': active_tab === DBOT_TABS.CUSTOM_TRADER })}>
                <div
                    className={classNames('main__container', {
                        'main__container--active': active_tour && active_tab === DASHBOARD && !isDesktop,
                    })}
                >
                    <div className='main__tabs-navigation' ref={tabsNavigationRef}>
                        <Tabs active_index={active_tab} className='main__tabs' onTabItemClick={handleTabChange} top>
                            <div
                                label={
                                    <>
                                        <LabelPairedObjectsColumnCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--text-general)'
                                        />
                                        <Localize i18n_default_text='Dashboard' />
                                    </>
                                }
                                id='id-dbot-dashboard'
                            >
                                <Dashboard handleTabChange={handleTabChange} />
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedPuzzlePieceTwoCaptionBoldIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--text-general)'
                                        />
                                        <Localize i18n_default_text='Bot Builder' />
                                    </>
                                }
                                id='id-bot-builder'
                            />
                            <div
                                label={
                                    <>
                                        <LabelPairedChartLineCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--text-general)'
                                        />
                                        <Localize i18n_default_text='Charts' />
                                    </>
                                }
                                id={
                                    is_chart_modal_visible || is_trading_view_modal_visible
                                        ? 'id-charts--disabled'
                                        : 'id-charts'
                                }
                            >
                                <Suspense
                                    fallback={<ChunkLoader message={localize('Please wait, loading chart...')} />}
                                >
                                    <ChartWrapper show_digits_stats={false} />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <svg aria-hidden='true' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round'><path d='M3 3v18h18M7 15l4-5 4 2 5-6' /></svg>
                                        <Localize i18n_default_text='Analysis' />
                                    </>
                                }
                                id='id-analysis'
                            >
                                <Suspense fallback={<ChunkLoader message={localize('Loading Digit Analyzer...')} />}>
                                    {process.env.PUBLIC_ANALYSIS_GATEWAY_ENABLED === 'true' ? (
                                        active_tab === DBOT_TABS.ANALYSIS && (
                                            <AnalysisPaywall accountId={activeLoginid} authorized={isAuthorized} onLogin={handleLoginGeneration}>
                                                <DigitAnalyzer />
                                            </AnalysisPaywall>
                                        )
                                    ) : <DigitAnalyzer />}
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <svg aria-hidden='true' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round'><path d='M4 6h16M4 12h16M4 18h16' /></svg>
                                        <Localize i18n_default_text='Bulk Trader' />
                                    </>
                                }
                                id='id-bulk-trader'
                            >
                                <BulkTraderErrorBoundary>
                                    <Suspense fallback={<ChunkLoader message={localize('Loading Bulk Trader...')} />}>
                                        <BulkTrader />
                                    </Suspense>
                                </BulkTraderErrorBoundary>
                            </div>
                            <div
                                label={
                                    <>
                                        <svg aria-hidden='true' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round'><path d='M5 8h14v12H5zM12 8V4M8 13h1m6 0h1M9 17h6' /></svg>
                                        <Localize i18n_default_text='Trading Bots' />
                                    </>
                                }
                                id='id-trading-bots'
                            >
                                <Suspense fallback={<ChunkLoader message={localize('Loading trading bots...')} />}>
                                    <TradingBots />
                                </Suspense>
                            </div>
                            <div label={<><svg aria-hidden='true' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round'><path d='M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4' /></svg><Localize i18n_default_text='Custom Trader' /></>} id='id-custom-trader'>
                                <Suspense fallback={<ChunkLoader message={localize('Loading Custom Trader...')} />}>
                                    <CustomTrader />
                                </Suspense>
                            </div>
                            <div id='id-match-hunter' label={<><svg aria-hidden='true' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8'><circle cx='12' cy='12' r='9'/><circle cx='12' cy='12' r='5'/><circle cx='12' cy='12' r='1'/></svg><Localize i18n_default_text='Match Hunter' /></>}>
                                <Suspense fallback={<ChunkLoader message={localize('Loading Match Hunter...')} />}><MatchHunter /></Suspense>
                            </div>
                            <div id='id-signals' label={<><svg aria-hidden='true' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8'><circle cx='12' cy='12' r='9'/><circle cx='12' cy='12' r='5'/><path d='m12 12 7-7'/></svg><Localize i18n_default_text='Signals' /></>}>
                                <Suspense fallback={<ChunkLoader message={localize('Loading Signals...')} />}><Signals accountId={activeLoginid||''} authorized={isAuthorized} /></Suspense>
                            </div>
                            <div id='id-manual-trader' label={<><svg aria-hidden='true' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round'><path d='M3 3v18h18M7 14l4-5 4 4 5-7M16 6h4v4'/></svg><Localize i18n_default_text='Manual Trader' /></>}>
                                <Suspense fallback={<ChunkLoader message={localize('Loading Manual Trader...')} />}><ManualTrader /></Suspense>
                            </div>
                            <div id='id-copy-trading' label={<><svg aria-hidden='true' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round'><rect x='8' y='8' width='12' height='12' rx='2'/><path d='M16 5V4H4v12h1'/></svg><Localize i18n_default_text='Copy Trading' /></>}>
                                <Suspense fallback={<ChunkLoader message={localize('Loading Copy Trading...')} />}>
                                    {active_tab === DBOT_TABS.COPY_TRADING && <CopyTrading
                                        accountId={activeLoginid}
                                        authorized={isAuthorized}
                                        onLogin={handleLoginGeneration}
                                        onOpenTrader={(tool: 'custom' | 'manual' | 'bulk') => handleTabChange({
                                            custom: DBOT_TABS.CUSTOM_TRADER,
                                            manual: DBOT_TABS.MANUAL_TRADER,
                                            bulk: DBOT_TABS.BULK_TRADER,
                                        }[tool])}
                                    />}
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <LegacyGuide1pxIcon
                                            height='16px'
                                            width='16px'
                                            fill='var(--text-general)'
                                            className='icon-general-fill-g-path'
                                        />
                                        <Localize i18n_default_text='Tutorials' />
                                    </>
                                }
                                id='id-tutorials'
                            >
                                <div className='tutorials-wrapper'>
                                    <Suspense
                                        fallback={
                                            <ChunkLoader message={localize('Please wait, loading tutorials...')} />
                                        }
                                    >
                                        <Tutorial handleTabChange={handleTabChange} />
                                    </Suspense>
                                </div>
                            </div>
                            <div id='id-community' label={<><svg aria-hidden='true' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round'><path d='M20 11a7 7 0 0 1-7 7H8l-4 3v-6a7 7 0 1 1 16-4Z'/><path d='M9 11h6'/></svg><Localize i18n_default_text='Community' /></>}>
                                <Suspense fallback={<ChunkLoader message={localize('Loading community...')} />}><CommunityHub /></Suspense>
                            </div>
                        </Tabs>
                        {!isDesktop && canScrollTabsLeft && (
                            <button
                                type='button'
                                className='main__tabs-scroll-button main__tabs-scroll-button--left'
                                aria-label='Scroll navigation tabs left'
                                title='More tabs to the left'
                                onClick={() => scrollTabs(-1)}
                            >
                                {'<'}
                            </button>
                        )}
                        {!isDesktop && canScrollTabsRight && (
                            <button
                                type='button'
                                className='main__tabs-scroll-button main__tabs-scroll-button--right'
                                aria-label='Scroll navigation tabs right'
                                title='More tabs to the right'
                                onClick={() => scrollTabs(1)}
                            >
                                {'>'}
                            </button>
                        )}
                    </div>
                </div>
            </div>
            <DesktopWrapper>
                {![DBOT_TABS.ANALYSIS, DBOT_TABS.BULK_TRADER, DBOT_TABS.TRADING_BOTS, DBOT_TABS.CUSTOM_TRADER, DBOT_TABS.MATCH_HUNTER, DBOT_TABS.SIGNALS, DBOT_TABS.MANUAL_TRADER, DBOT_TABS.COPY_TRADING, DBOT_TABS.COMMUNITY].includes(active_tab) && (
                    <div className='main__run-strategy-wrapper'>
                        <RunStrategy />
                        <RunPanel />
                    </div>
                )}
                <ChartModal />
                <TradingViewModal />
            </DesktopWrapper>
            <MobileWrapper>
                {![DBOT_TABS.ANALYSIS, DBOT_TABS.BULK_TRADER, DBOT_TABS.TRADING_BOTS, DBOT_TABS.CUSTOM_TRADER, DBOT_TABS.MATCH_HUNTER, DBOT_TABS.SIGNALS, DBOT_TABS.MANUAL_TRADER, DBOT_TABS.COPY_TRADING, DBOT_TABS.COMMUNITY].includes(active_tab) && !is_open && <RunPanel />}
            </MobileWrapper>
            <Dialog
                cancel_button_text={cancel_button_text || localize('Cancel')}
                className='dc-dialog__wrapper--fixed'
                confirm_button_text={ok_button_text || localize('Ok')}
                has_close_icon
                is_mobile_full_width={false}
                is_visible={is_dialog_open}
                onCancel={onCancelButtonClick}
                onClose={onCloseDialog}
                onConfirm={onOkButtonClick || onCloseDialog}
                portal_element_id='modal_root'
                title={title}
                login={handleLoginGeneration}
                dismissable={dismissable} // Prevents closing on outside clicks
                is_closed_on_cancel={is_closed_on_cancel}
            >
                {message}
            </Dialog>

            {/* Trade Type Confirmation Modal */}
            {(() => {
                const modalProps = getTradeTypeModalProps();
                return (
                    <TradeTypeConfirmationModal
                        is_visible={modalProps.is_visible}
                        trade_type_display_name={modalProps.trade_type_display_name}
                        current_trade_type={modalProps.current_trade_type}
                        current_trade_type_display_name={modalProps.current_trade_type_display_name}
                        onConfirm={modalProps.onConfirm}
                        onCancel={modalProps.onCancel}
                    />
                );
            })()}
        </React.Fragment>
    );
});

export default AppWrapper;
