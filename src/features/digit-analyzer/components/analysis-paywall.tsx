import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { isAdminTestRequested } from '@/services/admin-test-kit';
import { AnalysisSimulationContext, verifiedAnalysisSimulation } from './analysis-simulation-access';
import { OAuthTokenExchangeService } from '@/services/oauth-token-exchange.service';
import { parseAnalysisAccess, type AnalysisAccess } from './analysis-access';
import AnalysisCheckoutPreview from './analysis-checkout-preview';
import { parseCheckoutCatalog, parsePaymentSummary, type CheckoutCatalog, type SubmitCheckout, type CheckPilotStatus } from './analysis-live-checkout-types';
import { getCheckoutAttempt, saveCheckoutAttempt, clearCheckoutAttempt } from './analysis-checkout-recovery';
import { GatewayHeader, GatewayStatus, GatewayActions } from './analysis-gateway-ui';
import './analysis-paywall.scss';

type Props = { accountId: string; authorized: boolean; onLogin: () => void; children: ReactNode };
type Result = { receipt: string; accountId: string; attempt: number; access: AnalysisAccess | null; catalog: CheckoutCatalog | null };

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
            let catalog: CheckoutCatalog | null = null;
            try {
                let { response, data } = await request('check');
                if (current() && data?.code === 'CUSTOMER_NOT_FOUND') {
                    ({ response, data } = await request('register'));
                }
                if (response.ok && data?.success === true) access = parseAnalysisAccess(data.analysis);
                // Registration returns access; fetch the checkout catalog separately.
                if(current() && access?.reason==='purchase_required' && !data.checkout_catalog){
                    ({response,data}=await request('check'));
                    access=response.ok&&data?.success===true?parseAnalysisAccess(data.analysis):null;
                }
                if(access?.reason==='purchase_required')catalog=parseCheckoutCatalog(data,access);
                if(access?.has_purchased){const saved=getCheckoutAttempt(accountId);if(saved)clearCheckoutAttempt(accountId,saved);}
            } catch { /* A network failure never grants access. */ }
            if (current()) setResult({ receipt, accountId, attempt, access, catalog });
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
            OAuthTokenExchangeService.getAuthInfo()?.identity_receipt !== receipt || !latest) throw new Error('Access unavailable.');
        if(latest.reason!=='purchase_required'||latest.price!==access.price||latest.currency!==access.currency){
            setAttempt(a=>a+1);throw new Error('Access or price changed.');
        }
        const catalog=parseCheckoutCatalog(data,latest);
        if(!catalog)throw new Error('Payment configurations could not be retrieved.');
        return catalog;
    }, [ready, access, accountId, receipt, token]);
    const submitCheckout: SubmitCheckout = useCallback(async (phone, paymentId, quote) => {
        if (!ready || !access || access.reason!=='purchase_required' || isAdminTestRequested() ||
            OAuthTokenExchangeService.getAuthInfo()?.identity_receipt !== receipt) throw new Error('SESSION_CHANGED');
        if(Date.parse(quote.expiresAt)<=Date.now())throw new Error('QUOTE_EXPIRED');
        if(!saveCheckoutAttempt(accountId,paymentId))throw new Error('RECOVERY_UNAVAILABLE');
        const res = await fetch('/api/third-party/identity', {
            method: 'POST', cache: 'no-store', credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify({ action: 'checkout', accountId, receipt, paymentId, phone, quoteToken:quote.quoteToken }),
        });
        const data = await res.json();
        if (!res.ok || data?.success !== true){
            const code=typeof data?.code==='string'?data.code:'CHECKOUT_OUTCOME_UNKNOWN';
            // Only explicit pre-dispatch rejection allows this local attempt to be cleared.
            if(['QUOTE_CONFIRMATION_REQUIRED','QUOTE_EXPIRED','PRICE_CHANGED','PRICE_OR_CHANNEL_CHANGED','METHOD_UNAVAILABLE','ALREADY_PURCHASED','PAYMENT_PENDING','BAD_REQUEST'].includes(code))clearCheckoutAttempt(accountId,paymentId);
            throw new Error(code);
        }
        const payment=parsePaymentSummary(data.payment);
        if (!payment || payment.id !== paymentId || payment.payment_method!=='mpesa'|| payment.currency!=='KES'||Number(payment.amount)!==Number(quote.amount)||
            !['accepted','unknown','check_status'].includes(data.outcome)) throw new Error('CHECKOUT_OUTCOME_UNKNOWN');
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
        const payment=parsePaymentSummary(data.payment);
        if(!payment)throw new Error('Status unavailable');
        const hasAccess=latest.has_access&&latest.has_purchased;
        if(['failed','cancelled','expired'].includes(data.payment.status)||(data.payment.status==='paid'&&hasAccess))clearCheckoutAttempt(accountId,paymentId);
        return { status: data.payment.status, hasAccess, payment };
    }, [ready, accountId, receipt, token]);
    if (simulated && paperReady && verifiedAnalysisSimulation(accountId)) return <AnalysisSimulationContext.Provider value={true}>{children}</AnalysisSimulationContext.Provider>;
    if (access?.has_access && !simulated) return <>{children}</>;

    return (
        <section className='analysis-paywall' aria-label='Analysis Tool access'>
            <div className='analysis-paywall__card'>
                {!simulated && ready && current && access?.reason === 'purchase_required' ? (
                    <AnalysisCheckoutPreview key={JSON.stringify([receipt, accountId, access.price, access.currency, attempt])}
                        accountId={accountId} access={access} initialCatalog={current.catalog} recoveryId={getCheckoutAttempt(accountId)} loadMethods={loadMethods} submitCheckout={submitCheckout}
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
