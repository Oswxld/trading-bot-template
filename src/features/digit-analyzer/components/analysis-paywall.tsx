import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { isAdminTestRequested } from '@/services/admin-test-kit';
import { AnalysisSimulationContext, verifiedAnalysisSimulation } from './analysis-simulation-access';
import { OAuthTokenExchangeService } from '@/services/oauth-token-exchange.service';
import { parseAnalysisAccess, type AnalysisAccess } from './analysis-access';
import AnalysisCheckoutPreview from './analysis-checkout-preview';
import { parsePreviewPaymentMethods } from './analysis-payment-methods';
import { parsePilotQuote, type PilotResult, type CheckPilotStatus } from './analysis-live-checkout-types';
import { GatewayHeader, GatewayStatus, GatewayActions } from './analysis-gateway-ui';
import './analysis-paywall.scss';

type Props = { accountId: string; authorized: boolean; onLogin: () => void; children: ReactNode };
type Result = { receipt: string; accountId: string; attempt: number; access: AnalysisAccess | null };

export default function AnalysisPaywall({ accountId, authorized, onLogin, children }: Props) {
    const simulated = isAdminTestRequested() || /_ADMIN_TEST$/i.test(accountId);
    const auth = authorized && !simulated ? OAuthTokenExchangeService.getAuthInfo() : null;
    const receipt = auth?.identity_receipt ?? '';
    const token = auth?.access_token ?? '';
    const ready = authorized && !simulated && /^[A-Za-z0-9_-]{1,128}$/.test(accountId) && !!receipt && !!token;
    const [attempt, setAttempt] = useState(0);
    const [result, setResult] = useState<Result | null>(null);
    const [paperReady, setPaperReady] = useState(false);
    useEffect(() => {
        const check = () => setPaperReady(verifiedAnalysisSimulation(accountId));
        check();
        const timer = window.setInterval(check, 500);
        return () => window.clearInterval(timer);
    }, [accountId]);

    useEffect(() => {
        if (!ready) return;
        const controller = new AbortController();
        const current = () => !controller.signal.aborted && !isAdminTestRequested() &&
            OAuthTokenExchangeService.getAuthInfo()?.identity_receipt === receipt;
        const request = async (action: 'check' | 'register') => {
            const response = await fetch('/api/third-party/identity', {
                method: 'POST', cache: 'no-store', credentials: 'same-origin',
                signal: controller.signal,
                headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
                body: JSON.stringify({ action, accountId, receipt }),
            });
            return { response, data: await response.json() };
        };
        const verify = async () => {
            let access: AnalysisAccess | null = null;
            try {
                let { response, data } = await request('check');
                if (current() && data?.code === 'CUSTOMER_NOT_FOUND') {
                    ({ response, data } = await request('register'));
                }
                if (response.ok && data?.success === true) access = parseAnalysisAccess(data.analysis);
            } catch { /* A network failure never grants access. */ }
            if (current()) setResult({ receipt, accountId, attempt, access });
        };
        void verify();
        return () => controller.abort();
    }, [ready, receipt, token, accountId, attempt]);

    const current = ready && result?.receipt === receipt && result.accountId === accountId && result.attempt === attempt ? result : null;
    const access = current?.access;
    const loadMethods = useCallback(async (signal: AbortSignal) => {
        if (!ready || !access || isAdminTestRequested()) throw new Error('Access must be verified.');
        const response = await fetch('/api/third-party/identity', {
            method: 'POST', cache: 'no-store', credentials: 'same-origin', signal,
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify({ action: 'check', accountId, receipt }),
        });
        const data = await response.json();
        const latest = response.ok && data?.success === true ? parseAnalysisAccess(data.analysis) : null;
        if (signal.aborted || isAdminTestRequested() ||
            OAuthTokenExchangeService.getAuthInfo()?.identity_receipt !== receipt ||
            !latest || latest.reason !== 'purchase_required' || latest.price !== access.price ||
            latest.currency !== access.currency) throw new Error('Access or price changed. Return and refresh access.');
        const methods = parsePreviewPaymentMethods(data.payment_methods);
        if (methods === null) throw new Error('Payment configurations could not be retrieved.');
        const pending = data.pending_payment;
        if (pending != null && (typeof pending.id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(pending.id) || pending.status !== 'pending')) throw new Error('Invalid pending payment');
        return { methods, pilot: parsePilotQuote(data.pilot_checkout), pendingPaymentId: pending?.id ?? null };
    }, [ready, access, accountId, receipt, token]);
    const submitCheckout = useCallback(async (phone: string, paymentId: string): Promise<PilotResult> => {
        if (!ready || !access || access.price !== '5.00' || access.currency !== 'KES' || isAdminTestRequested() ||
            OAuthTokenExchangeService.getAuthInfo()?.identity_receipt !== receipt) throw new Error('CHECKOUT_OUTCOME_UNKNOWN');
        const res = await fetch('/api/third-party/identity', {
            method: 'POST', cache: 'no-store', credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify({ action: 'checkout', accountId, receipt, paymentId, phone }),
        });
        const data = await res.json();
        if (!res.ok || data?.success !== true) throw new Error(typeof data?.code === 'string' ? data.code : 'CHECKOUT_OUTCOME_UNKNOWN');
        if (data.payment?.id !== paymentId || data.payment?.status !== 'pending' ||
            (data.outcome !== 'accepted' && data.outcome !== 'unknown')) throw new Error('CHECKOUT_OUTCOME_UNKNOWN');
        return { outcome: data.outcome, paymentId };
    }, [ready, access, accountId, receipt, token]);
    const checkPaymentStatus: CheckPilotStatus = useCallback(async (paymentId, signal) => {
        if (!ready || isAdminTestRequested() || OAuthTokenExchangeService.getAuthInfo()?.identity_receipt !== receipt) throw new Error('Session changed');
        const response = await fetch('/api/third-party/identity', {
            method: 'POST', cache: 'no-store', credentials: 'same-origin', signal,
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify({ action: 'payment_status', accountId, receipt, paymentId }),
        });
        const data = await response.json();
        const latest = response.ok && data?.success === true ? parseAnalysisAccess(data.analysis) : null;
        if (signal.aborted || isAdminTestRequested() || OAuthTokenExchangeService.getAuthInfo()?.identity_receipt !== receipt || !latest || data.payment?.id !== paymentId || !['pending','paid','failed','cancelled','expired','refunded','partially_refunded','chargeback'].includes(data.payment.status)) throw new Error('Status unavailable');
        return { status: data.payment.status, hasAccess: latest.has_access && latest.has_purchased };
    }, [ready, accountId, receipt, token]);
    if (simulated && paperReady && verifiedAnalysisSimulation(accountId)) return <AnalysisSimulationContext.Provider value={true}>{children}</AnalysisSimulationContext.Provider>;
    if (access?.has_access && !simulated) return <>{children}</>;

    return (
        <section className='analysis-paywall' aria-label='Analysis Tool access'>
            <div className='analysis-paywall__card'>
                {!simulated && ready && current && access?.reason === 'purchase_required' ? (
                    <AnalysisCheckoutPreview key={JSON.stringify([receipt, accountId, access.price, access.currency, attempt])}
                        accountId={accountId} access={access} loadMethods={loadMethods} submitCheckout={submitCheckout}
                        checkPaymentStatus={checkPaymentStatus} onRefresh={() => setAttempt(a => a + 1)} />
                ) : <>
                    <GatewayHeader accountId={ready ? accountId : undefined}/>
                    <div className='ag-body ag-center'>
                        {simulated ? <GatewayStatus title='Connecting your test account' tone='pending' loading>
                            <p>Sign in through the admin portal if needed. We're getting your simulated account ready.</p>
                            <p className='ag-note'>SIMULATED — no genuine license or payment is created.</p>
                        </GatewayStatus> : !ready ? <>
                            <GatewayStatus title='Welcome to your Analysis Tool' icon='chart'>
                                <p>Sign in with Deriv to check whether you already have access.</p>
                            </GatewayStatus>
                            <GatewayActions><button type='button' className='analysis-paywall__primary' onClick={onLogin}>Sign in with Deriv <span aria-hidden='true'>→</span></button></GatewayActions>
                        </> : !current ? <div role='status'><GatewayStatus title='Checking your access' loading>
                            <p>We're checking whether your connected Deriv account already has access.</p>
                        </GatewayStatus></div> : !access ? <>
                            <div role='alert'><GatewayStatus title="We couldn't check your access" tone='error'><p>Try again, or sign in again to reconnect your account.</p></GatewayStatus></div>
                            <GatewayActions><button type='button' className='analysis-paywall__primary' onClick={() => setAttempt(a => a + 1)}>Retry access check</button><button type='button' onClick={onLogin}>Sign in again</button></GatewayActions>
                        </> : <GatewayStatus title='Analysis access is unavailable'><p>This website isn't currently offering Analysis Tool access.</p></GatewayStatus>}
                    </div>
                </>}
            </div>
        </section>
    );
}
