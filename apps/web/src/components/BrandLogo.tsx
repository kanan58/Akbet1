// AKbet logo. One small WebP from our own host (about 14 KB), with fixed width/height so nothing jumps while it loads.
// No JS, no external requests. The alt text is the brand name, which reads the same in English, Amharic and Afaan Oromo.
export const LOGO_W = 224;
export const LOGO_H = 108;

export default function BrandLogo({ size = "md", priority = false }: { size?: "sm" | "md" | "lg"; priority?: boolean }) {
  return (
    <img
      className={`brand-logo brand-${size}`}
      src="/brand/akbet-logo.webp"
      width={LOGO_W}
      height={LOGO_H}
      alt="AKbet"
      decoding="async"
      {...(priority ? { fetchPriority: "high" as const } : {})}
    />
  );
}

// Loading placeholder: the 2 KB AKbet mark with a soft pulse (no motion when the device asks for less).
export function BrandSplash() {
  return (
    <div className="brand-splash" role="status" aria-label="AKbet">
      <img src="/brand/akbet-mark.webp" width={96} height={96} alt="" decoding="async" />
    </div>
  );
}

// Small mark for staff screen titles (agent, sub-admin, super admin). Decorative: the title text next to it is the label.
export function BrandMark({ size = 28 }: { size?: number }) {
  return <img className="brand-mark" src="/brand/akbet-mark.webp" width={size} height={size} alt="" decoding="async" />;
}
