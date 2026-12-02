import { createRequire } from 'node:module';
import path from 'node:path';
import { logger } from './logger';

/**
 * 出站网络初始化：
 * - `HTTPS_PROXY` / `HTTP_PROXY` / `ALL_PROXY`：把全局 fetch 换成走代理的 undici fetch
 *   （venera-runtime 的 Network 使用全局 fetch，因此一并生效）。
 * - `TLS_INSECURE=1`：允许自签/被中间人替换的证书（仅内网自签代理场景使用）。
 */
export function configureOutboundNetwork(): void {
  if (process.env.TLS_INSECURE === '1') {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
    logger.warn('net', 'TLS_INSECURE=1：已关闭 TLS 证书校验，仅建议在自签代理环境使用');
  }

  const proxy =
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    process.env.ALL_PROXY ||
    process.env.all_proxy;
  if (!proxy) return;

  try {
    const nodeRequire = createRequire(path.join(process.cwd(), 'noop.js'));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const undici = nodeRequire('undici') as any;
    const dispatcher = new undici.ProxyAgent(proxy);
    const originalFetch = globalThis.fetch;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).fetch = (input: any, init: any = {}) =>
      undici.fetch(input, {
        ...init,
        dispatcher,
      });
    logger.info('net', `出站代理已启用：${proxy.replace(/\/\/[^@]*@/, '//***@')}`);
    void originalFetch;
  } catch (e) {
    logger.warn('net', `启用出站代理失败（缺少 undici？）：${(e as Error).message}`);
  }
}
