import { useCallback, useEffect, useRef, useState } from 'react';

/** 防抖值。 */
export function useDebouncedValue<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/** 媒体查询（SSR 安全）。 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window === 'undefined' ? false : window.matchMedia(query).matches,
  );
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

/** 设置页面标题。 */
export function useDocumentTitle(title: string | null | undefined): void {
  useEffect(() => {
    if (!title) return;
    const prev = document.title;
    document.title = `${title} · Venera Web`;
    return () => {
      document.title = prev;
    };
  }, [title]);
}

/** 稳定的回调引用。 */
export function useEventCallback<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const ref = useRef(fn);
  useEffect(() => {
    ref.current = fn;
  }, [fn]);
  return useCallback((...args: A) => ref.current(...args), []);
}

/** 定时器（自动清理）。 */
export function useInterval(callback: () => void, delay: number | null): void {
  const saved = useEventCallback(callback);
  useEffect(() => {
    if (delay === null) return;
    const id = window.setInterval(() => saved(), delay);
    return () => window.clearInterval(id);
  }, [delay, saved]);
}

/** 挂载后再执行一次（StrictMode 下也只执行一次副作用主体）。 */
export function useIsMounted(): () => boolean {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return () => mounted.current;
}
