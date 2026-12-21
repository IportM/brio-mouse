import { createContext, useContext, useEffect, useState } from "react";
import { readSpaceSetting, saveSpaceSetting } from "./nativeSpaceContext";

// Built-in references must not overwrite the active subject's display settings.
export const ReferenceSettingsContext = createContext<string | null>(null);
const referenceSettings = new Map<string, unknown>();

export function useSpaceSetting<T>(name: string, initial: T | (() => T)) {
  const reference = useContext(ReferenceSettingsContext);
  const referenceKey = reference ? `${reference}:${name}` : null;
  const [value, setValue] = useState<T>(() => {
    const fallback = typeof initial === "function" ? (initial as () => T)() : initial;
    return referenceKey ? referenceSettings.has(referenceKey) ? referenceSettings.get(referenceKey) as T : fallback : readSpaceSetting(name, fallback);
  });
  useEffect(() => {
    if (referenceKey) referenceSettings.set(referenceKey, value);
    else saveSpaceSetting(name, value);
  }, [name, value, referenceKey]);
  return [value, setValue] as const;
}
