import { useEffect, useState, type CSSProperties } from 'react';
import { IconImage } from './icons';

export interface ImageWithFallbackProps {
  src?: string | null;
  alt?: string;
  className?: string;
  style?: CSSProperties;
  /** 加载完成回调：返回自然宽高（用于宽图拆分判定）。 */
  onMeasured?: (width: number, height: number) => void;
  /** 加载失败回调。 */
  onError?: () => void;
  /** 覆盖占位文字。 */
  placeholder?: string;
  /** 隐藏占位图标，仅显示底色。 */
  bare?: boolean;
}

/**
 * 统一图片组件：
 * - 全部图片强制 lazy / async / no-referrer；
 * - 加载失败显示占位；
 * - src 变化时重置状态。
 */
export function ImageWithFallback({
  src,
  alt,
  className,
  style,
  onMeasured,
  onError,
  placeholder,
  bare,
}: ImageWithFallbackProps) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setFailed(false);
    setLoaded(false);
  }, [src]);

  const showImage = !!src && !failed;

  return (
    <div className={['imgwrap', className].filter(Boolean).join(' ')} style={style}>
      {showImage ? (
        <img
          className={`imgwrap-img${loaded ? ' is-loaded' : ''}`}
          src={src}
          alt={alt ?? ''}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onLoad={(e) => {
            setLoaded(true);
            const el = e.currentTarget;
            onMeasured?.(el.naturalWidth, el.naturalHeight);
          }}
          onError={() => {
            setFailed(true);
            onError?.();
          }}
        />
      ) : null}
      {!showImage || !loaded ? (
        <div className={`imgwrap-fallback${bare ? ' is-bare' : ''}`} aria-hidden={showImage}>
          {!showImage && !bare ? (
            <>
              <IconImage size={22} />
              {placeholder ? <span>{placeholder}</span> : null}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
