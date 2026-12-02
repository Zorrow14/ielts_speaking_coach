/**
 * Stand-in for `next/navigation` inside the responsive fixtures only. The
 * fixture renderer sets `globalThis.__FIXTURE_PATHNAME__` before rendering, so
 * the Nav shows the right item as current. Nothing here navigates.
 */
type FixtureGlobal = { __FIXTURE_PATHNAME__?: string };

export function usePathname(): string {
  return (globalThis as FixtureGlobal).__FIXTURE_PATHNAME__ ?? "/";
}

export function useRouter() {
  const nothing = () => undefined;
  return { push: nothing, replace: nothing, back: nothing, forward: nothing, refresh: nothing, prefetch: nothing };
}

export function useSearchParams(): URLSearchParams {
  return new URLSearchParams();
}
