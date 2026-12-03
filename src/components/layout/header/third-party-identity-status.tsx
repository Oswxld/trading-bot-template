import { useEffect } from 'react';
import { isAdminTestRequested } from '@/services/admin-test-kit';
import { OAuthTokenExchangeService } from '@/services/oauth-token-exchange.service';

const ORIGIN = 'https://oswaldtest.vercel.app';
const REGISTERED = 'third_party_identity_registered';
const ACCESS = 'third_party_identity_access';
const validAccount = (id: string) => /^[A-Za-z0-9_-]{1,128}$/.test(id) && !/_ADMIN_TEST$/i.test(id);

// The existing login action is the only user interaction. Verification runs
// automatically on genuine sign-in and account changes. No extra prompt,
// tracking of page views, or client-side authorization of paid features.
const ThirdPartyIdentityStatus = ({ accountId, authorized }: { accountId: string; authorized: boolean }) => {
    const enabled = window.location.origin === ORIGIN && authorized && validAccount(accountId) && !isAdminTestRequested();
    const auth = enabled ? OAuthTokenExchangeService.getAuthInfo() : null;
    const receipt = auth?.identity_receipt ?? '';
    const token = auth?.access_token ?? '';

    useEffect(() => {
        if (!enabled || !token || !receipt) {
            sessionStorage.removeItem(ACCESS);
            return;
        }
        const controller = new AbortController();
        const current = () => !controller.signal.aborted && !isAdminTestRequested() &&
            OAuthTokenExchangeService.getAuthInfo()?.identity_receipt === receipt;
        const request = async (action: 'register' | 'check') => {
            const response = await fetch('/api/third-party/identity', {
                method: 'POST',
                cache: 'no-store',
                credentials: 'same-origin',
                signal: controller.signal,
                headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
                body: JSON.stringify({ action, accountId, receipt }),
            });
            return { response, data: await response.json() };
        };
        const run = async () => {
            sessionStorage.removeItem(ACCESS);
            try {
                let { response, data } = await request(sessionStorage.getItem(REGISTERED) === receipt ? 'check' : 'register');
                if (!current()) return;
                if (data?.code === 'CUSTOMER_NOT_FOUND') {
                    sessionStorage.removeItem(REGISTERED);
                    ({ response, data } = await request('register'));
                }
                if (!current()) return;
                if (!response.ok || data?.success !== true || !data.analysis) {
                    // Diagnostic codes only. Do not claim the Deriv login has
                    // expired when an upstream authentication request fails.
                    console.warn('[Customer identity] Verification unavailable:', response.status, data?.code ?? 'UNKNOWN');
                    return;
                }
                sessionStorage.setItem(REGISTERED, receipt);
                // UI hint only; any future paywall must verify on the server.
                sessionStorage.setItem(ACCESS, JSON.stringify({ accountId, analysis: data.analysis }));
            } catch {
                if (current()) console.warn('[Customer identity] Verification unavailable');
            }
        };
        void run();
        return () => { controller.abort(); sessionStorage.removeItem(ACCESS); };
    }, [enabled, accountId, token, receipt]);

    return null;
};
export default ThirdPartyIdentityStatus;
