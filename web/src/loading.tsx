import { useState, useEffect } from "react";

// Only the request that waited the full interval may show a loading indicator.
export function useDelayed<T>(pending: T | undefined) {
  const [delayed, setDelayed] = useState<T>();
  useEffect(() => {
    if (pending === undefined) {
      setDelayed(undefined);
      return;
    }
    const timer = setTimeout(() => setDelayed(pending), 300);
    return () => clearTimeout(timer);
  }, [pending]);
  return pending !== undefined && delayed === pending;
}
export function Loading({ children }: { children: string }) {
  const visible = useDelayed(true);
  return visible ? (
    <span role="status" className="muted">
      {children}
    </span>
  ) : null;
}
