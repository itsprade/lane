// Your name: the one you set in Settings → Profile, else your Mac account's full name.
import { useQuery } from "@tanstack/react-query";
import { call } from "./engine";
import { useSettings } from "./queries";

export function useUserName(): { full: string | null; first: string | null; fromMac: string | null } {
  const s = useSettings().data;
  const mac = useQuery({ queryKey: ["macUserName"], queryFn: () => call<string | null>("macUserName"), staleTime: Infinity, meta: { static: true } });
  const full = s?.user_name?.trim() || mac.data || null;
  return { full, first: full ? full.split(/\s+/)[0]! : null, fromMac: mac.data ?? null };
}

export function greeting(d = new Date()): string {
  const h = d.getHours();
  return h < 5 ? "Working late" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}
