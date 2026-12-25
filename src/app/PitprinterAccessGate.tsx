import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api_base } from '@/external/bot-skeleton';
import { useApiBase } from '@/hooks/useApiBase';
import { isAdminTestActive } from '@/services/admin-test-kit';
import { OAuthTokenExchangeService } from '@/services/oauth-token-exchange.service';
import PitprinterLanding from './PitprinterLanding';

export const PitprinterOAuthState = createContext({ pending: false, failed: false });

/**
 * Public pages never mount the dashboard or its trading components.
 * A restored token is only a candidate: wait for an authorized broker account
 * before entering. Keep the existing dashboard mounted across account switches
 * and reconnects once authorized, but return to the landing page on logout.
 */
export function PitprinterAccessGate({ children }: { children: ReactNode }) {
    const oauth = useContext(PitprinterOAuthState);
    const { isAuthorized, activeLoginid } = useApiBase();
    const hasSession = isAdminTestActive() || OAuthTokenExchangeService.isAuthenticated();
    const verified = hasSession && isAuthorized && !!activeLoginid;
    const entered = useRef(false);
    const attempted = useRef(false);
    const [restoreFailed, setRestoreFailed] = useState(false);

    useEffect(() => {
        if (verified) entered.current = true;
        if (!hasSession) {
            entered.current = false;
            attempted.current = false;
            setRestoreFailed(false);
        }
    }, [verified, hasSession]);

    useEffect(() => {
        if (oauth.pending || !hasSession || verified || entered.current || attempted.current) return;
        attempted.current = true;
        let mounted = true;
        const timer = window.setTimeout(() => {
            if (mounted) setRestoreFailed(true);
        }, 25000);
        // OAuthTokenExchangeService already starts the broker connection after a
        // fresh callback. Only create one here if restoring a saved session.
        if (!api_base.api || api_base.api.connection.readyState > 1) {
            void api_base.init().catch(() => {
                if (mounted) setRestoreFailed(true);
            });
        }
        return () => { mounted = false; window.clearTimeout(timer); };
    }, [oauth.pending, hasSession, verified]);

    if (verified || (entered.current && hasSession && !!activeLoginid)) return <>{children}</>;
    if (oauth.pending || (hasSession && !restoreFailed && !entered.current)) {
        return <main className="pp-page" style={{ display: 'grid', placeItems: 'center', textAlign: 'center', padding: 24 }}>
            <div className="pp-card" style={{ padding: 32, maxWidth: 380 }}>
                <img src="/pitprinter-icon.webp" alt="" width="72" height="72" style={{ margin: '0 auto 18px' }} />
                <h2 style={{ fontSize: 24, marginBottom: 12 }}>Connecting to Deriv</h2>
                <p role="status">Verifying your trading session securely…</p>
            </div>
        </main>;
    }
    return <PitprinterLanding authError={oauth.failed || restoreFailed} />;
}

