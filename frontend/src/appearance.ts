import { useSyncExternalStore } from "react";

export function preference(key: string) {
  try {
    return localStorage.getItem("dispatch." + key);
  } catch {
    return null;
  }
}

export function remember(key: string, value: string) {
  try {
    localStorage.setItem("dispatch." + key, value);
  } catch {
    // Private browsing may block local storage. Keep the session usable.
  }
}

let dark = preference("theme") === "dark";
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useDarkMode() {
  return useSyncExternalStore(subscribe, () => dark);
}
export function toggleDarkMode() {
  dark = !dark;
  remember("theme", dark ? "dark" : "light");
  listeners.forEach((listener) => listener());
}

export function chartPalette(dark: boolean) {
  return {
    paper_bgcolor: "transparent",
    plot_bgcolor: "transparent",
    font: {
      color: dark ? "#eee7ff" : "#342644",
      family: "Inter, system-ui, sans-serif",
    },
    colorway: dark
      ? ["#bc9cff", "#55d4bf", "#f7bb79", "#83bffd", "#fc9dcc"]
      : ["#7042bd", "#087a72", "#ad5318", "#266ba6", "#aa356a"],
  };
}
