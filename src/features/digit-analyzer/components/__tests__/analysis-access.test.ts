import { parseAnalysisAccess } from '../analysis-access';

const locked = { website_active: true, has_purchased: false, paywall_enabled: true, has_access: false,
    price: '5.00', currency: 'KES', reason: 'purchase_required' };

describe('Analysis paywall response validation', () => {
    it('uses server-provided pricing', () => {
        expect(parseAnalysisAccess(locked)).toEqual(locked);
        expect(parseAnalysisAccess({ ...locked, price: '75.00', currency: 'USD' })?.price).toBe('75.00');
    });
    it('accepts a licensed account or a disabled paywall', () => {
        expect(parseAnalysisAccess({ ...locked, has_purchased: true, has_access: true, reason: 'active_license' })?.has_access).toBe(true);
        expect(parseAnalysisAccess({ ...locked, paywall_enabled: false, has_access: true, reason: 'paywall_disabled' })?.has_access).toBe(true);
    });
    it('does not unlock an inactive website', () => {
        expect(parseAnalysisAccess({ ...locked, website_active: false, has_purchased: true, reason: 'website_inactive' })?.has_access).toBe(false);
    });
    it('rejects missing, inconsistent or invalid results', () => {
        for (const value of [null, {}, { ...locked, has_access: true }, { ...locked, price: '0' }, { ...locked, currency: 'XYZ' }, { ...locked, reason: 'active_license' }]) {
            expect(parseAnalysisAccess(value)).toBeNull();
        }
    });
});
