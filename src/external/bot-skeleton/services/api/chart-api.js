import { getDefaultServerURL } from '@/components/shared/utils/config/config';
import { isAdminTestActive } from '@/services/admin-test-kit';
import { createDerivConnection, generateDerivApiInstance } from './appId';

class ChartAPI {
    api;
    chart_active_symbols = null;

    // Never put account credentials on the chart feed. Its lifetime follows
    // the workspace, including when the selected trading account changes.
    init = async (_force = false, sharedApi) => {
        if (isAdminTestActive()) {
            this.dispose();
            this.api = sharedApi || await generateDerivApiInstance();
            return;
        }
        if (this.market?.connection.readyState <= 1) return;
        this.dispose();
        const market = createDerivConnection(getDefaultServerURL());
        this.market = this.api = market;
        market.connection.addEventListener('close', () => {
            if (this.market !== market) return;
            this.retry = setTimeout(() => {
                if (this.market === market && !isAdminTestActive()) void this.init();
            }, 2500);
        });
        this.heartbeat = setInterval(() => {
            if (market.connection.readyState === 1) {
                Promise.resolve(market.send({ time: 1 })).catch(() => undefined);
            }
        }, 30000);
    };

    dispose() {
        clearTimeout(this.retry);
        clearInterval(this.heartbeat);
        const previous = this.market;
        this.market = this.api = undefined;
        previous?.connection.close();
    }
}

export default new ChartAPI();
