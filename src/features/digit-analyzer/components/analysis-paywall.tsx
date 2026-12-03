import { useEffect, useState, type ReactNode } from 'react';
import { isAdminTestRequested } from '@/services/admin-test-kit';
import { OAuthTokenExchangeService } from '@/services/oauth-token-exchange.service';
import { parseAnalysisAccess, type AnalysisAccess } from './analysis-access';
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
    if (access?.has_access) return <>{children}</>;

    return (
        <section className='analysis-paywall' aria-labelledby='analysis-paywall-title'>
            <div className='analysis-paywall__card'>
                <p className='analysis-paywall__eyebrow'>ANALYSIS TOOL</p>
                <h2 id='analysis-paywall-title'>Market analysis access</h2>
                {simulated ? (
                    <p>Use a genuine Deriv sign-in to check your analysis license. Simulated accounts cannot purchase or verify access.</p>
                ) : !ready ? (
                    <>
                        <p>Sign in with Deriv to check your analysis access.</p>
                        <button type='button' onClick={onLogin}>Sign in with Deriv</button>
                    </>
                ) : !current ? (
                    <p role='status'>Checking your access securely…</p>
                ) : !access ? (
                    <>
                        <p role='alert'>Access could not be verified. Please retry or sign in again.</p>
                        <button type='button' onClick={() => setAttempt(a => a + 1)}>Retry access check</button>
                        <button type='button' onClick={onLogin}>Sign in again</button>
                    </>
                ) : access.reason === 'website_inactive' ? (
                    <p>This website is not currently offering Analysis Tool access.</p>
                ) : (
                    <>
                        <p>Explore live and historical market ticks, digit distributions and observed statistical patterns.</p>
                        <div className='analysis-paywall__price'>{access.currency} {access.price}</div>
                        <p>One-time Analysis Tool license for your verified account on this website.</p>
                        <button type='button' disabled>Checkout not available yet</button>
                        <p role='note'>Payment is not enabled in this test. No money will be collected.</p>
                        <button type='button' onClick={() => setAttempt(a => a + 1)}>Refresh access</button>
                        <p className='analysis-paywall__disclaimer'>Historical observations do not predict future outcomes or guarantee trading profits. This is a market statistics tool, not investment advice.</p>
                    </>
                )}
            </div>
        </section>
    );
}
