// Shared footer, rendered once by app/layout.tsx so every page gets it.
// Text only: no images, no fonts, no client JS, so it costs almost nothing on 2G/EDGE.
export const FOOTER_TEXT = "copyright © AKbet owned by Flutter , UK.";

export default function SiteFooter() {
  return (
    <footer className="site-footer" role="contentinfo">
      <p>{FOOTER_TEXT}</p>
    </footer>
  );
}
