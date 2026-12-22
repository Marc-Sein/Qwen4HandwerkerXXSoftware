/** Hash-Routing mit Query-Parametern (#rechnungen?status=OFFEN, #termine?tag=…). */
import { useEffect, useState } from "react";

export interface Route {
  name: string;
  query: URLSearchParams;
}

export function parseHash(): Route {
  const roh = (location.hash || "#dashboard").replace(/^#/, "");
  const [pfad, qs] = roh.split("?");
  return { name: pfad || "dashboard", query: new URLSearchParams(qs ?? "") };
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(parseHash);
  useEffect(() => {
    const onChange = () => setRoute(parseHash());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

export function navigate(name: string, query?: Record<string, string | undefined>): void {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) if (v) qs.set(k, v);
  const str = qs.toString();
  location.hash = `#${name}${str ? `?${str}` : ""}`;
}