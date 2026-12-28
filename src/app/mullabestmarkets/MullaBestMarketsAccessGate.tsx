import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api_base } from '@/external/bot-skeleton';
import { useApiBase } from '@/hooks/useApiBase';
import { isAdminTestActive } from '@/services/admin-test-kit';
import { OAuthTokenExchangeService } from '@/services/oauth-token-exchange.service';
import MullaBestMarketsLanding from './MullaBestMarketsLanding';

export const MullaBestMarketsOAuthState = createContext({ pending: false, failed: false });

/** The normal public pages must not mount the dashboard or initialize trading.
 * The existing AdminSessionGate independently verifies the Supabase session
 * before allowing the private, local-only simulator to initialize as before.
 */
export function MullaBestMarketsAccessGate({ children }: { children: ReactNode }) {
    const oauth = useContext(MullaBestMarketsOAuthState);
    const { isAuthorized, activeLoginid } = useApiBase();
    const adminSession = isAdminTestActive();
    const hasSession = OAuthTokenExchangeService.isAuthenticated();
    const verified = hasSession && isAuthorized && !!activeLoginid;
    const entered = useRef(false);
    const [restoreFailed, setRestoreFailed] = useState(false);

    useEffect(() => {
        if (verified && !oauth.pending && !adminSession) entered.current = true;
        if (!hasSession || adminSession) {
            entered.current = false;
            setRestoreFailed(false);
        }
    }, [verified, hasSession, adminSession, oauth.pending]);

    useEffect(() => {
        if (oauth.pending || adminSession || !hasSession || verified || entered.current) return;
        let mounted = true;
        const timer = window.setTimeout(() => {
            if (mounted) setRestoreFailed(true);
        }, 25000);
        // Fresh OAuth callbacks already initialize the broker connection.
        // Restored sessions need to initialize it before mounting trading tools.
        if (!api_base.api || api_base.api.connection.readyState > 1) {
            void api_base.init().catch(() => {
                if (mounted) setRestoreFailed(true);
            });
        }
        return () => { mounted = false; window.clearTimeout(timer); };
    }, [oauth.pending, adminSession, hasSession, verified]);

    // A Supabase-verified and balance-synchronized admin session is not a Deriv
    // OAuth session. Preserve its original simulator startup and isolation.
    if (adminSession) return <>{children}</>;
    if (!oauth.pending && (verified || (entered.current && hasSession && !!activeLoginid))) return <>{children}</>;
    if (oauth.pending || (hasSession && !restoreFailed && !entered.current)) {
        return <main className="mb-page" style={{ display: 'grid', placeItems: 'center', textAlign: 'center', padding: 24 }}>
            <div className="clay-card-ceramic" style={{ padding: 32, maxWidth: 380 }}>
                <img src="/mullabestmarkets-mark.svg" alt="" width="72" height="72" style={{ margin: '0 auto 18px' }} />
                <h2 style={{ fontSize: 24, marginBottom: 12 }}>Connecting to Deriv</h2>
                <p role="status">Verifying your trading session securely…</p>
            </div>
        </main>;
    }
    return <MullaBestMarketsLanding authError={oauth.failed || restoreFailed} />;
}
