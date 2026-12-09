import { createContext } from 'react';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { getAdminAuthUser } from '@/services/admin-supabase-auth';
import { isAdminTestSessionReady, TEST_DEMO_ID, TEST_REAL_ID } from '@/services/admin-test-kit';
export const AnalysisSimulationContext = createContext(false);
export const verifiedAnalysisSimulation = (accountId: string) => Boolean(
    getAdminAuthUser()?.id && (accountId === TEST_DEMO_ID || accountId === TEST_REAL_ID) &&
    api_base.account_id === accountId && isAdminTestSessionReady(api_base)
);
