/**
 * Deriv OAuth authorization-code exchange (Vercel Node.js Function).
 *
 * Only POST from the configured website is accepted. This endpoint talks to
 * Deriv's token endpoint server-side, never storing or logging authorization
 * codes, PKCE verifiers, or OAuth access tokens.
 *
 * Required Vercel environment variables:
 *   CLIENT_ID          - OAuth application ID for this client deployment
 *   OAUTH_REDIRECT_URI - Exact registered URI, e.g. https://client.example.com
 */
import { issueLoginReceipt } from '../../server/third-party/login-receipt.mjs';
import { configuredIdentityOrigin, isApprovedIdentityRequest } from '../../server/third-party/identity-origin.mjs';

const noStore = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' };

const respond = (data, status) =>
    new Response(JSON.stringify(data), { status, headers: noStore });

const isNonEmpty = (value, maxLength) =>
    typeof value === 'string' && value.length > 0 && value.length <= maxLength;

// Temporary YOLO failure diagnostics. Only emit fixed categories and numeric metrics.
// Never log tokens, account data, response bodies, headers, or raw exception messages.
const logOwnerFailure = (origin, stage, start, response, payload, error, scope) => {
    if (origin !== 'https://www.yolotraders.site' || Date.now() >= Date.parse('2026-12-29T19:35:00Z')) return;
    try {
        const code = payload?.errors?.[0]?.code ?? payload?.error?.code ?? payload?.error_code ?? payload?.error;
        const knownCodes = ['Unauthorized', 'UnauthorizedAccess', 'AccessDenied', 'AccountNotFound',
            'ValidationError', 'BadInputRequest', 'RateLimit', 'InternalServerError', 'InvalidToken',
            'InvalidAppID', 'InvalidAppId', 'PermissionDenied', 'InsufficientScope', 'InvalidScope',
            'invalid_token', 'insufficient_scope', 'invalid_credentials', 'over_request_rate_limit'];
        const network = error?.cause?.code ?? error?.code;
        const kind = error?.name === 'TimeoutError' ? 'timeout'
            : error?.name === 'AbortError' ? 'aborted'
            : error instanceof SyntaxError ? 'invalid_json'
            : error ? 'exception' : !response?.ok ? 'http_error' : 'unexpected_response';
        console.warn('[YOLO owner verification]', JSON.stringify({
            stage, kind, elapsedMs: Date.now() - start, status: response?.status ?? null,
            tradeScope: typeof scope === 'string' ? scope.split(/\s+/).includes('trade') : null,
            html: response?.headers?.get('content-type')?.includes('text/html') ?? false,
            providerCode: knownCodes.includes(code) ? code : null,
            networkCode: ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'ECONNREFUSED',
                'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'].includes(network) ? network : null,
        }));
    } catch {
        // Diagnostics must never affect sign-in.
    }
};

export default {
    async fetch(request) {
        if (request.method !== 'POST') {
            return respond({ error: 'method_not_allowed' }, 405);
        }

        const clientId = process.env.CLIENT_ID?.trim();
        const redirectUri = process.env.OAUTH_REDIRECT_URI?.trim();
        if (!clientId || !redirectUri) {
            return respond({ error: 'not_configured', error_description: 'OAuth deployment settings are missing.' }, 503);
        }

        const expectedOrigin = configuredIdentityOrigin(process.env);
        if (!expectedOrigin) {
            return respond({ error: 'not_configured', error_description: 'Invalid configured redirect URI.' }, 503);
        }

        // Prevent another site from using this deployment as an arbitrary OAuth proxy.
        const requestOrigin = request.headers.get('origin');
        const diagnostic = (stage, details = {}) => {
            if (expectedOrigin === 'https://oswaldtest.vercel.app') {
                console.info('[Owner Verification]', stage, JSON.stringify(details));
            }
        };
        diagnostic('oauth_request', { originMatches: requestOrigin === expectedOrigin });
        // Accept the configured site and its explicitly approved Apex Wealth alias.
        // The OAuth redirect_uri sent to Deriv remains exactly as registered.
        if (!isApprovedIdentityRequest(request, process.env)) {
            return respond({ error: 'forbidden_origin' }, 403);
        }
        if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
            return respond({ error: 'invalid_request' }, 415);
        }

        try {
            // An OAuth code and verifier are short: reject larger payloads.
            const raw = await request.text();
            if (raw.length > 4096) return respond({ error: 'invalid_request' }, 413);
            const body = JSON.parse(raw);
            if (!body || typeof body !== 'object') return respond({ error: 'invalid_request' }, 400);

            const payload = body;
            const { code, code_verifier: verifier, redirect_uri: suppliedRedirect } = payload;
            if (
                !isNonEmpty(code, 2048) ||
                !isNonEmpty(verifier, 128) ||
                typeof verifier !== 'string' ||
                verifier.length < 43 ||
                suppliedRedirect !== redirectUri
            ) {
                return respond({ error: 'invalid_request', error_description: 'Invalid OAuth code, verifier or redirect URI.' }, 400);
            }

            const form = new URLSearchParams({
                grant_type: 'authorization_code',
                client_id: clientId,
                redirect_uri: redirectUri,
                code,
                code_verifier: verifier,
            });
            const upstream = await fetch('https://auth.deriv.com/oauth2/token', {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: form.toString(),
                signal: AbortSignal.timeout(15000),
            });

            const data = await upstream.json();
            if (!data || typeof data !== 'object') {
                return respond({ error: 'invalid_response' }, 502);
            }

            const result = data;
            if (!upstream.ok || typeof result.access_token !== 'string') {
                return respond({
                    error: typeof result.error === 'string' ? result.error : 'token_exchange_failed',
                    error_description: typeof result.error_description === 'string'
                        ? result.error_description : 'Deriv rejected the authorization code.',
                }, 400);
            }

            // Owner-linked sign-in is restricted to the isolated test deployment.
            // The account list is fetched server-side using this newly exchanged OAuth token.
            // Never accept a claimed account ID from the browser.
            const ownerId = process.env.AUTO_ADMIN_DERIV_ACCOUNT_ID?.trim();
            diagnostic('oauth_success', {
                ownerConfigured: Boolean(ownerId),
                ownerIdSuffix: ownerId ? ownerId.slice(-4) : null,
            });
            if (ownerId) {
                let stage = 'deriv_accounts';
                let start = Date.now();
                let response;
                const logFailure = (payload, error) =>
                    logOwnerFailure(expectedOrigin, stage, start, response, payload, error, result.scope);
                try {
                    const accountsResponse = await fetch('https://api.derivws.com/trading/v1/options/accounts', {
                        headers: { Authorization: `Bearer ${result.access_token}` },
                        signal: AbortSignal.timeout(10000),
                    });
                    response = accountsResponse;
                    const accountData = await accountsResponse.json();
                    diagnostic('account_list_response', {
                        httpStatus: accountsResponse.status,
                        isArray: Array.isArray(accountData?.data),
                    });
                    if (!accountsResponse.ok || !Array.isArray(accountData?.data)) {
                        logFailure(accountData);
                        return respond({ error: 'owner_verification_failed' }, 502);
                    }
                    stage = 'account_comparison';
                    const owner = accountData.data.find(account =>
                        account?.account_id === ownerId && account?.account_type === 'real'
                    );
                    const exactMatches = accountData.data.filter(account => account?.account_id === ownerId);
                    diagnostic('account_comparison', {
                        accountCount: accountData.data.length,
                        accounts: accountData.data.map(account => ({
                            idSuffix: typeof account?.account_id === 'string' ? account.account_id.slice(-4) : null,
                            accountType: ['real', 'demo'].includes(account?.account_type) ? account.account_type : 'other_or_missing',
                            exactIdMatch: account?.account_id === ownerId,
                        })),
                        exactIdMatch: exactMatches.length > 0,
                        realAccountMatch: Boolean(owner),
                    });
                    if (owner) {
                        stage = 'supabase_config';
                        response = undefined;
                        const email = process.env.ADMIN_SUPABASE_EMAIL?.trim();
                        const password = process.env.ADMIN_SUPABASE_PASSWORD;
                        const url = process.env.PUBLIC_SUPABASE_URL?.trim().replace(/\/$/, '');
                        const key = process.env.PUBLIC_SUPABASE_ANON_KEY?.trim();
                        diagnostic('supabase_config', {
                            emailConfigured: Boolean(email), passwordConfigured: Boolean(password),
                            urlConfigured: Boolean(url), publicKeyConfigured: Boolean(key),
                        });
                        if (!email || !password || !url || !/^https:\/\/[a-z0-9.-]+$/i.test(url) || !key) {
                            return respond({ error: 'owner_simulation_not_configured' }, 503);
                        }
                        stage = 'supabase_auth';
                        start = Date.now();
                        const authResponse = await fetch(`${url}/auth/v1/token?grant_type=password`, {
                            method: 'POST',
                            headers: { apikey: key, 'Content-Type': 'application/json' },
                            body: JSON.stringify({ email, password }),
                            signal: AbortSignal.timeout(10000),
                        });
                        response = authResponse;
                        const session = await authResponse.json();
                        diagnostic('supabase_auth_response', {
                            httpStatus: authResponse.status,
                            sessionReturned: authResponse.ok && typeof session?.access_token === 'string' &&
                                typeof session?.refresh_token === 'string',
                        });
                        if (!authResponse.ok || typeof session?.access_token !== 'string' ||
                            typeof session?.refresh_token !== 'string') {
                            logFailure(session);
                            return respond({ error: 'owner_simulation_auth_failed' }, 403);
                        }
                        // No live Deriv access token is delivered for this test-only session.
                        // Return only the session necessary for the existing authenticated paper-wallet RPCs.
                        return respond({
                            admin_auto_simulation: true,
                            admin_session: {
                                access_token: session.access_token,
                                refresh_token: session.refresh_token,
                                expires_in: session.expires_in,
                            },
                        }, 200);
                    }
                } catch (error) {
                    logFailure(undefined, error);
                    diagnostic('owner_verification_exception');
                    return respond({ error: 'owner_verification_failed' }, 502);
                }
            }

            diagnostic('ordinary_oauth_path');
            // Only the genuine OAuth path can receive a login receipt. Owner
            // simulation returns earlier and never gets one. Misconfigured
            // identity integration must not interrupt ordinary Deriv login.
            let identityReceipt;
            try {
                // Both approved browser origins receive a receipt bound to the
                // same configured website, app and canonical signing origin.
                if (isApprovedIdentityRequest(request, process.env)) {
                    identityReceipt = issueLoginReceipt(result.access_token, result.expires_in) || undefined;
                }
            } catch {
                diagnostic('identity_receipt_unavailable');
            }
            // This app currently needs the token in the browser for Deriv WebSocket
            // account/OTP initialization. A later BFF design can use HttpOnly sessions.
            return respond({
                access_token: result.access_token,
                identity_receipt: identityReceipt,
                token_type: typeof result.token_type === 'string' ? result.token_type : 'Bearer',
                expires_in: typeof result.expires_in === 'number' ? result.expires_in : 3600,
                scope: typeof result.scope === 'string' ? result.scope : undefined,
            }, 200);
        } catch {
            // Never return raw upstream request details or credentials to the browser.
            return respond({ error: 'network_error', error_description: 'OAuth token exchange could not be completed.' }, 502);
        }
    },
};
