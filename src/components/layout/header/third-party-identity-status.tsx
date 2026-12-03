import { useEffect, useState } from 'react';
import { isAdminTestRequested } from '@/services/admin-test-kit';
import { OAuthTokenExchangeService } from '@/services/oauth-token-exchange.service';

const ORIGIN = 'https://oswaldtest.vercel.app';
const CONSENT = 'third_party_identity_consent';
const REGISTERED = 'third_party_identity_registered';
type Access = {
    website_active: boolean;
    has_purchased: boolean;
    paywall_enabled: boolean;
    has_access: boolean;
    reason: string;
};
const validAccount = (id: string) => /^[A-Za-z0-9_-]{1,128}$/.test(id) && !/_ADMIN_TEST$/i.test(id);
const readMarker = (key: string) => {
    try { return sessionStorage.getItem(key); } catch { return null; }
};
const saveMarker = (key: string, receipt: string) => {
    try { sessionStorage.setItem(key, receipt); } catch { /* status is still available in this view */ }
};

// Registration is opt-in, not part of simulation, and does not gate access or
// enable checkout. The backend is the source of truth for the access status.
const ThirdPartyIdentityStatus = ({ accountId, authorized }: { accountId: string; authorized: boolean }) => {
    const enabled = window.location.origin === ORIGIN && authorized && validAccount(accountId) && !isAdminTestRequested();
    const auth = enabled ? OAuthTokenExchangeService.getAuthInfo() : null;
    const receipt = auth?.identity_receipt ?? '';
    const token = auth?.access_token ?? '';
    const [consent, setConsent] = useState('');
    const [attempt, setAttempt] = useState(0);
    const [result, setResult] = useState<{ receipt: string; accountId: string; access?: Access; message: string } | null>(null);
    const agreed = !!receipt && (consent === receipt || readMarker(CONSENT) === receipt);

    useEffect(() => {
        if (!enabled || !token || !receipt || !agreed) return;
        const controller = new AbortController();
        let cancelled = false;
        const run = async () => {
            setResult({ receipt, accountId, message: 'Verifying customer and Analysis Tool access…' });
            try {
                const action = readMarker(REGISTERED) === receipt ? 'check' : 'register';
                const response = await fetch('/api/third-party/identity', {
                    method: 'POST',
                    cache: 'no-store',
                    credentials: 'same-origin',
                    signal: controller.signal,
                    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
                    body: JSON.stringify({ action, accountId, receipt, consent: true }),
                });
                const data = await response.json();
                if (cancelled || isAdminTestRequested() || OAuthTokenExchangeService.getAuthInfo()?.identity_receipt !== receipt) return;
                if (!response.ok || data?.success !== true || !data.analysis) {
                    if (data?.code === 'CUSTOMER_NOT_FOUND') {
                        try { sessionStorage.removeItem(REGISTERED); } catch { /* retry manually */ }
                    }
                    setResult({ receipt, accountId, message: data?.code === 'GENUINE_SESSION_REQUIRED'
                        ? 'Identity session expired. Sign in again to verify access.'
                        : 'Customer verification is unavailable. Retry when ready.' });
                    return;
                }
                saveMarker(REGISTERED, receipt);
                const access: Access = data.analysis;
                const message = !access.website_active ? 'Website is inactive.'
                    : access.has_access ? 'Analysis Tool access verified.'
                    : 'Analysis Tool license required. Checkout is not enabled in this test.';
                setResult({ receipt, accountId, access, message });
            } catch {
                if (!cancelled) setResult({ receipt, accountId, message: 'Customer verification unavailable. Try again.' });
            }
        };
        void run();
        return () => { cancelled = true; controller.abort(); };
    }, [enabled, accountId, token, receipt, agreed, attempt]);

    if (!enabled || !token) return null;
    if (!receipt) return <p role='status'>Sign in again to enable the customer identity test.</p>;
    if (!agreed) return (
        <div className='third-party-identity-status' role='region' aria-label='Customer identity consent'>
            <p>With your permission, this website records your verified Deriv account IDs and login event to check your Analysis Tool license. No payment or trade is submitted by this verification.</p>
            <button type='button' onClick={() => { saveMarker(CONSENT, receipt); setConsent(receipt); }}>Agree and verify access</button>
        </div>
    );
    const current = result?.receipt === receipt && result.accountId === accountId ? result : null;
    return (
        <div className='third-party-identity-status' role='region' aria-label='Customer access verification'>
            <p role='status'>{current?.message ?? 'Verifying customer and Analysis Tool access…'}</p>
            <button type='button' onClick={() => setAttempt(n => n + 1)}>Refresh access status</button>
        </div>
    );
};
export default ThirdPartyIdentityStatus;
