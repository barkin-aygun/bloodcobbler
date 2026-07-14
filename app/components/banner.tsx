import { Link } from "react-router";

/**
 * A uniform, deliberately plain banner card used across the home dashboard and
 * detail pages. Real banner art comes later — for now it's a tidy card with a
 * name, one line of meta, and up to one highlighted stat. Keep it minimal.
 */
export function Banner({
  to,
  name,
  meta,
  stat,
}: {
  to: string;
  name: string;
  meta?: string;
  stat?: { label: string; value: string };
}) {
  return (
    <Link
      to={to}
      className="block rounded-lg border border-line bg-surface px-5 py-4 transition-colors hover:border-gold"
    >
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="truncate font-semibold text-parchment">{name}</div>
          {meta && <div className="mt-0.5 text-xs text-muted">{meta}</div>}
        </div>
        {stat && (
          <div className="shrink-0 text-right">
            <div className="text-xs text-muted">{stat.label}</div>
            <div className="font-semibold text-gold">{stat.value}</div>
          </div>
        )}
      </div>
    </Link>
  );
}
