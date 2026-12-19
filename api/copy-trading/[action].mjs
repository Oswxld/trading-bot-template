// Keep management operations within a single Vercel function (Hobby limit).
// Existing public URLs and individual authorization checks are unchanged.
// Order execution functions remain separate and cannot be selected through this router.
import authorization from '../../server/copy-trading-http/authorization.mjs';
import bulkProfile from '../../server/copy-trading-http/bulk-profile.mjs';
import dashboard from '../../server/copy-trading-http/dashboard.mjs';
import enroll from '../../server/copy-trading-http/enroll.mjs';
import role from '../../server/copy-trading-http/role.mjs';
import settings from '../../server/copy-trading-http/settings.mjs';

const routes = new Map([
    ['/api/copy-trading/authorization', authorization.fetch],
    ['/api/copy-trading/bulk-profile', bulkProfile.fetch],
    ['/api/copy-trading/dashboard', dashboard.fetch],
    ['/api/copy-trading/enroll', enroll.fetch],
    ['/api/copy-trading/role', role.fetch],
    ['/api/copy-trading/settings', settings.fetch],
]);

// Vercel's dynamic route supplies its matched segment as a query parameter.
// Remove only the exact route parameter matching the allowlisted pathname.
// Never use a query parameter to select a handler or accept extra parameters.
export function normalizeManagementRequest(request) {
    const url = new URL(request.url);
    if (!routes.has(url.pathname) || !url.search) return request;
    const action = url.pathname.split('/').pop();
    if (url.searchParams.size !== 1 || url.searchParams.get('action') !== action) return request;
    url.search = '';
    return new Request(url, request);
}

export default {
    async fetch(request) {
        const handler = routes.get(new URL(request.url).pathname);
        if (!handler) {
            return Response.json({ success: false, code: 'NOT_FOUND' }, {
                status: 404,
                headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' },
            });
        }
        return handler(normalizeManagementRequest(request));
    },
};
