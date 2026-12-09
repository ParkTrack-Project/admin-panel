import { createContext, useContext, useLayoutEffect } from 'react';

export type ShellPageInfo = { detail?: string; count?: number; onBack?: () => void | Promise<void> };

export const ShellPageInfoContext = createContext<(info: ShellPageInfo) => void>(() => {});
export const PartnerNamesContext = createContext<ReadonlyMap<number, string>>(new Map());

export function useShellPageInfo({ detail, count, onBack }: ShellPageInfo) {
  const setInfo = useContext(ShellPageInfoContext);
  useLayoutEffect(() => {
    setInfo({ detail, count, onBack });
    return () => setInfo({});
  }, [setInfo, detail, count, onBack]);
}
