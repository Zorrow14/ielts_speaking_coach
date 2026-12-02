/**
 * Stand-in for `next/link` inside the responsive fixtures only. The real Link
 * renders an <a> with the same class and href; outside a Next app it needs a
 * router context, so the fixtures use this plain anchor. Wired by esbuild alias
 * in scripts/sweep-fixtures.mts, never by the app's own build.
 */
import type { AnchorHTMLAttributes, ReactNode } from "react";

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  href: string | { pathname?: string };
  children?: ReactNode;
};

export default function Link({ href, children, ...rest }: Props) {
  const target = typeof href === "string" ? href : (href.pathname ?? "/");
  return (
    <a href={target} {...rest}>
      {children}
    </a>
  );
}
