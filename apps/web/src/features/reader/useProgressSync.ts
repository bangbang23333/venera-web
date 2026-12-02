import { useCallback, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { beaconProgress } from '../../api/client';
import { putProgress, type ProgressPayload } from '../../api/queries';

export interface ProgressTarget extends ProgressPayload {
  /** 关掉同步（加载中、错误态） */
  enabled: boolean;
}

function payloadOf(value: ProgressTarget): ProgressPayload {
  const { enabled: _enabled, ...payload } = value;
  return payload;
}

/**
 * 进度同步：
 * - 翻页后 1.5s 防抖上报；
 * - 切章/卸载立即上报；
 * - 页面卸载用 sendBeacon 兜底。
 */
export function useProgressSync(target: ProgressTarget | null): { flush: () => void } {
  const qc = useQueryClient();
  const latest = useRef<ProgressTarget | null>(target);
  latest.current = target;

  const lastSent = useRef<string>('');
  const sentChapter = useRef<string | null | undefined>(undefined);
  const timer = useRef<number | null>(null);

  const send = useCallback(
    (value: ProgressTarget, useBeacon = false) => {
      const payload = payloadOf(value);
      const serialized = JSON.stringify(payload);
      if (serialized === lastSent.current) return;
      lastSent.current = serialized;
      sentChapter.current = payload.chapterId ?? null;
      if (useBeacon) {
        beaconProgress(payload);
        return;
      }
      putProgress(payload)
        .then(() => {
          void qc.invalidateQueries({ queryKey: ['history'] });
          void qc.invalidateQueries({ queryKey: ['library'] });
        })
        .catch(() => {
          // 失败后允许下一次重试
          lastSent.current = '';
        });
    },
    [qc],
  );

  /** 立即上报当前进度（切章前调用）。 */
  const flush = useCallback(() => {
    const value = latest.current;
    if (!value || !value.enabled) return;
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    send(value);
  }, [send]);

  // 防抖上报（仅在进度内容变化时重置计时器）
  const serializedTarget = target ? JSON.stringify(target) : '';
  useEffect(() => {
    if (!target || !target.enabled) return;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      const value = latest.current;
      if (value) send(value);
    }, 1500);
    return () => {
      if (timer.current !== null) {
        window.clearTimeout(timer.current);
        timer.current = null;
      }
    };
  }, [serializedTarget, send]);

  // 章节切换：立即上报
  const chapterKey = target?.chapterId ?? null;
  useEffect(() => {
    if (!target || !target.enabled) return;
    if (sentChapter.current !== undefined && sentChapter.current !== chapterKey) {
      const value = latest.current;
      if (value) send(value);
    }
  }, [chapterKey, send]);

  // 页面卸载兜底
  useEffect(() => {
    const onHide = () => {
      const value = latest.current;
      if (value && value.enabled) send(value, true);
    };
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      const value = latest.current;
      if (value && value.enabled) send(value, true);
    };
  }, [send]);

  return { flush };
}
