import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { federation } from '@module-federation/vite';

export default defineConfig(({ command, mode }) => {
  const isBuild = command === 'build' || mode === 'production';
  const portfolioUrl =
    process.env.VITE_PORTFOLIO_MFE_URL || (isBuild ? '/portfolio-mfe' : 'http://localhost:3001');
  const riskUrl =
    process.env.VITE_RISK_MFE_URL || (isBuild ? '/risk-mfe' : 'http://localhost:3002');
  const alertsUrl =
    process.env.VITE_ALERTS_MFE_URL || (isBuild ? '/alerts-mfe' : 'http://localhost:3003');

  return {
    plugins: [
      react(),
      federation({
        name: 'shell',
        remotes: {
          portfolio_mfe: {
            type: 'module',
            name: 'portfolio_mfe',
            entry: `${portfolioUrl}/remoteEntry.js`,
          },
          risk_mfe: {
            type: 'module',
            name: 'risk_mfe',
            entry: `${riskUrl}/remoteEntry.js`,
          },
          alerts_mfe: {
            type: 'module',
            name: 'alerts_mfe',
            entry: `${alertsUrl}/remoteEntry.js`,
          },
        },
        shared: {
          react: { singleton: true },
          'react-dom': { singleton: true },
        },
      }),
    ],
    server: {
      port: Number(process.env.PORT || 3100),
      strictPort: true,
      proxy: {
        '/portfolio-mfe': {
          target: 'http://localhost:3001',
          changeOrigin: true,
        },
        '/risk-mfe': {
          target: 'http://localhost:3002',
          changeOrigin: true,
        },
        '/alerts-mfe': {
          target: 'http://localhost:3003',
          changeOrigin: true,
        },
        '/api': {
          target: 'http://localhost:4000',
          changeOrigin: true,
        },
        '/auth': {
          target: 'http://localhost:4000',
          changeOrigin: true,
        },
        '/telemetry': {
          target: 'http://localhost:4000',
          changeOrigin: true,
        },
        '/health': {
          target: 'http://localhost:4000',
          changeOrigin: true,
        },
        '/ws': {
          target: 'ws://localhost:4000',
          ws: true,
          changeOrigin: true,
        },
      },
    },
    preview: {
      port: Number(process.env.PORT || 3100),
      strictPort: true,
      proxy: {
        '/portfolio-mfe': {
          target: 'http://localhost:3001',
          changeOrigin: true,
        },
        '/risk-mfe': {
          target: 'http://localhost:3002',
          changeOrigin: true,
        },
        '/alerts-mfe': {
          target: 'http://localhost:3003',
          changeOrigin: true,
        },
        '/api': {
          target: 'http://localhost:4000',
          changeOrigin: true,
        },
        '/auth': {
          target: 'http://localhost:4000',
          changeOrigin: true,
        },
        '/telemetry': {
          target: 'http://localhost:4000',
          changeOrigin: true,
        },
        '/health': {
          target: 'http://localhost:4000',
          changeOrigin: true,
        },
        '/ws': {
          target: 'ws://localhost:4000',
          ws: true,
          changeOrigin: true,
        },
      },
    },
    build: {
      target: 'chrome89',
      minify: false,
      cssCodeSplit: false,
    },
  };
});
