import { CHINESE_PRODUCT_NAME, WORDMARK_PATH, WORDMARK_VIEWBOX } from '../../../../apps/desktop/src/brand';
import { cn } from '../../lib/utils.js';

export function BrandLettering() {
  return (
    <span className="brand-lettering">
      <svg viewBox={WORDMARK_VIEWBOX} fill="none" stroke="currentColor" strokeWidth="11.6" strokeLinecap="round" strokeLinejoin="round">
        <title>{CHINESE_PRODUCT_NAME}</title>
        <path d={WORDMARK_PATH} />
      </svg>
    </span>
  );
}

export default function BrandWordmark({ className }: { className?: string }) {
  return (
    <span className={cn('brand-wordmark', className)} role="img" aria-label={CHINESE_PRODUCT_NAME}>
      <img className="brand-wordmark-mark" src="/logo-256.png" alt="" draggable={false} />
      <BrandLettering />
    </span>
  );
}
