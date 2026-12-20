import { Link } from "react-router-dom";

/** Logo mark + wordmark, links to the boards page. */
export function Brand() {
  return (
    <Link
      to="/boards"
      aria-label="Brdysch — your boards"
      className="inline-flex shrink-0 items-center gap-2 rounded-sm text-ink hover:opacity-80"
    >
      <img src="/favicon.svg" alt="" width={40} height={22} className="h-[22px] w-auto" />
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
