import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { ApiError } from './api/client';
import { initOnlineWatcher, toast, toastAction } from './lib/stores';
import './styles/tokens.css';
import './styles/app.css';
import './styles/pages.css';
import './styles/reader.css';

/* ------------------------------ React Query ------------------------------ */

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => {
        if (error instanceof ApiError) return error.status >= 500 && failureCount < 2;
        return failureCount < 1;
      },
      refetchOnWindowFocus: false,
      staleTime: 10_000,
    },
    mutations: {
      retry: false,
    },
  },
});

/* ------------------------------ 全局监听 ------------------------------ */

initOnlineWatcher();

window.addEventListener('offline', () => {
  toast('网络已断开，进入离线模式', 'warning');
});

window.addEventListener('online', () => {
  toast('网络已恢复', 'success');
});

/* ------------------------------ Service Worker ------------------------------ */

const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    toastAction(
      '发现新版本',
      '立即更新',
      () => {
        void updateSW(true);
      },
      'info',
    );
  },
  onOfflineReady() {
    toast('应用已缓存，可离线打开', 'success');
  },
  onRegisterError() {
    // 注册失败不阻塞使用（例如非 HTTPS 环境）
  },
});

/* ------------------------------ 挂载 ------------------------------ */

const container = document.getElementById('root');
if (!container) throw new Error('未找到 #root 挂载点');

createRoot(container).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
