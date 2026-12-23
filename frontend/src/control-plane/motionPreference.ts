import { useEffect, useState } from "react";

export function useMotionPreference() {
  const [reduced, setReduced] = useState(
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [override, setOverride] = useState<"on" | "paused" | null>(() => {
    try {
      const saved = localStorage.getItem("cortex-motion");
      return saved === "on" || saved === "paused" ? saved : null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const change = () => setReduced(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  const enabled = override === "paused" ? false : true;
  useEffect(() => {
    document.documentElement.dataset.motion = enabled ? "on" : "off";
    try {
      localStorage.setItem("cortex-motion", enabled ? "on" : "paused");
    } catch {
      /* Storage is optional. */
    }
  }, [enabled]);
  return {
    enabled,
    reduced,
    toggle: () => setOverride((value) => (value === "paused" ? "on" : "paused")),
  };
}
