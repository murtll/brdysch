import { Link } from "react-router-dom";

// The logo mark is the favicon SVG used as a mask over `currentColor`, so it follows the theme
// (dark ink on light chrome, light ink on dark chrome) without a second asset.
const MARK_MASK = {
  maskImage: "url(/favicon.svg)",
  WebkitMaskImage: "url(/favicon.svg)",
  maskRepeat: "no-repeat",
  WebkitMaskRepeat: "no-repeat",
  maskPosition: "center",
  WebkitMaskPosition: "center",
  maskSize: "contain",
  WebkitMaskSize: "contain",
} as const;

/** Logo mark + wordmark, links to the boards page. */
export function Brand() {
  return (
    <Link
      to="/boards"
      aria-label="Brdysch — your boards"
      className="inline-flex shrink-0 items-center gap-2 rounded-sm text-ink hover:opacity-80"
    >
      <span aria-hidden className="block h-[22px] w-[40px] bg-current" style={MARK_MASK} />
      <span className="text-[15px] font-semibold tracking-tight">Brdysch</span>
    </Link>
  );
}

/** Corner-anchored brand for pages without their own header. */
export function BrandCorner() {
  return (
    <div className="absolute left-5 top-5">
      <Brand />
    </div>
  );
}
