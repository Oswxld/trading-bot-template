import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { pluginSass } from '@rsbuild/plugin-sass';
import { pluginBasicSsl } from './scripts/rsbuild-plugin-basic-ssl';

const path = require('path');
const customCopySelected = !process.env.COPY_TRADING_PROVIDER || process.env.COPY_TRADING_PROVIDER === 'custom';

const bulkCopySelected = process.env.COPY_TRADING_PROVIDER === 'bulk' &&
    process.env.COPY_TRADING_BULK_MANAGEMENT_ENABLED === 'true' && process.env.COPY_TRADING_DASHBOARD_ENABLED === 'true';

export default defineConfig({
    plugins: [
        pluginSass({
            sassLoaderOptions: {
                sourceMap: true,
                sassOptions: {
                    // includePaths: [path.resolve(__dirname, 'src')],
                },
                // additionalData: `@use "${path.resolve(__dirname, 'src/components/shared/styles')}" as *;`,
            },
            exclude: /node_modules/,
        }),
        pluginReact(),
        pluginBasicSsl(),
    ],
    source: {
        entry: {
            index: './src/main.tsx',
        },
        define: {
            // Define individual variables instead of replacing all of process.env.
            // Rsbuild CLI loads .env before evaluating this configuration.
            'process.env.APP_ENV': JSON.stringify(process.env.APP_ENV ?? ''),
            'process.env.CLIENT_ID': JSON.stringify(process.env.CLIENT_ID ?? ''),
            // OAuth callback is public; keep browser authorization and server exchange identical.
            'process.env.OAUTH_REDIRECT_URI': JSON.stringify(process.env.OAUTH_REDIRECT_URI?.trim() ?? ''),
            // Expose only the integration-presence boolean, never credentials.
            // A partially configured integration remains gated (fails closed).
            'process.env.PUBLIC_ANALYSIS_GATEWAY_ENABLED': JSON.stringify(
                ['THIRD_PARTY_CLIENT_ID', 'THIRD_PARTY_API_URL', 'THIRD_PARTY_SITE_SIGNING_SECRET']
                    .some(key => Boolean(process.env[key]?.trim())) ? 'true' : 'false'
            ),
            // Public presence flag only: partially configured routing fails closed.
            'process.env.PUBLIC_MANUAL_MASTER_ROUTING_ENABLED': JSON.stringify(
                (customCopySelected || (bulkCopySelected && process.env.COPY_TRADING_BULK_DEMO_ENABLED === 'true')) && (process.env.COPY_TRADING_MANUAL_MASTER_ENDPOINT === 'true' ||
                process.env.COPY_TRADING_MASTER_DEMO_TRANSPORT === 'true') ? 'true' : 'false'
            ),
            'process.env.PUBLIC_MANUAL_REAL_MASTER_ROUTING_ENABLED': JSON.stringify(
                (customCopySelected || (bulkCopySelected && process.env.COPY_TRADING_BULK_REAL_ENABLED === 'true')) && (process.env.COPY_TRADING_REAL_MASTER_ENDPOINT === 'true' ||
                process.env.COPY_TRADING_REAL_MASTER_TRANSPORT === 'true') ? 'true' : 'false'
            ),
            // Public Supabase configuration (never add a service-role secret here).
            'process.env.PUBLIC_SUPABASE_URL': JSON.stringify(process.env.PUBLIC_SUPABASE_URL ?? ''),
            'process.env.PUBLIC_SUPABASE_ANON_KEY': JSON.stringify(process.env.PUBLIC_SUPABASE_ANON_KEY ?? ''),
            // Stable UUID unique per client deployment, for idempotent sync cursors.
            'process.env.PUBLIC_SIM_CLIENT_ID': JSON.stringify(process.env.PUBLIC_SIM_CLIENT_ID ?? ''),
            // Public per-deployment community links; no credentials.
            'process.env.PUBLIC_COMMUNITY_INSTAGRAM_URL': JSON.stringify(process.env.PUBLIC_COMMUNITY_INSTAGRAM_URL ?? ''),
            'process.env.PUBLIC_COMMUNITY_TELEGRAM_URL': JSON.stringify(process.env.PUBLIC_COMMUNITY_TELEGRAM_URL ?? ''),
            'process.env.PUBLIC_COMMUNITY_WHATSAPP_CHANNEL_URL': JSON.stringify(process.env.PUBLIC_COMMUNITY_WHATSAPP_CHANNEL_URL ?? ''),
            // Public partner tracking parameters are embedded only in Deriv's Sign Up redirect.
            'process.env.AFFILIATE_TOKEN': JSON.stringify(process.env.AFFILIATE_TOKEN ?? ''),
            'process.env.AFFILIATE_TOKEN_PARAM': JSON.stringify(process.env.AFFILIATE_TOKEN_PARAM ?? 't'),
            'process.env.AFFILIATE_ID': JSON.stringify(process.env.AFFILIATE_ID ?? ''),
            'process.env.AFFILIATE_CAMPAIGN': JSON.stringify(process.env.AFFILIATE_CAMPAIGN ?? ''),
            'process.env.APP_ID': JSON.stringify(process.env.APP_ID ?? ''),
            'process.env.GD_CLIENT_ID': JSON.stringify(process.env.GD_CLIENT_ID ?? ''),
            'process.env.GD_APP_ID': JSON.stringify(process.env.GD_APP_ID ?? ''),
            'process.env.GD_API_KEY': JSON.stringify(process.env.GD_API_KEY ?? ''),
        },
        alias: {
            react: path.resolve('./node_modules/react'),
            'react-dom': path.resolve('./node_modules/react-dom'),
            '@/external': path.resolve(__dirname, './src/external'),
            '@/components': path.resolve(__dirname, './src/components'),
            '@/hooks': path.resolve(__dirname, './src/hooks'),
            '@/utils': path.resolve(__dirname, './src/utils'),
            '@/constants': path.resolve(__dirname, './src/constants'),
            '@/stores': path.resolve(__dirname, './src/stores'),
        },
    },
    output: {
        injectStyles: process.env.NODE_ENV === 'development',
        copy: [
            {
                from: 'node_modules/@deriv-com/smartcharts-champion/dist/*',
                to: 'js/smartcharts/[name][ext]',
                globOptions: {
                    ignore: ['**/*.LICENSE.txt'],
                },
            },
            { from: 'node_modules/@deriv-com/smartcharts-champion/dist/assets/*', to: 'assets/[name][ext]' },
            {
                from: 'node_modules/@deriv-com/smartcharts-champion/dist/assets/fonts/*',
                to: 'assets/fonts/[name][ext]',
            },
            {
                from: 'node_modules/@deriv-com/smartcharts-champion/dist/assets/shaders/*',
                to: 'assets/shaders/[name][ext]',
            },
            { from: path.join(__dirname, 'public') },
        ],
    },
    html: {
        template: './index.html',
    },
    server: {
        port: 8443,
        compress: true,
    },
    dev: {
        hmr: true,
    },
    performance: {
        // Configure Rsbuild's native bundle analyzer
        bundleAnalyze:
            process.env.BUNDLE_ANALYZE === 'true'
                ? {
                      analyzerMode: 'server',
                      analyzerHost: 'localhost',
                      analyzerPort: 8888,
                      openAnalyzer: true,
                      generateStatsFile: true,
                      statsFilename: 'stats.json',
                  }
                : undefined,
    },
    tools: {
        rspack: {
            plugins: [],
            resolve: {},
            module: {
                rules: [
                    {
                        test: /\.xml$/,
                        exclude: /node_modules/,
                        use: 'raw-loader',
                    },
                ],
            },
        },
    },
});
