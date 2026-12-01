import { createContext, useContext, useLayoutEffect } from 'react';

type ShellPageInfo = { detail?: string; count?: number };

export const ShellPageInfoContext = createContext<(info: ShellPageInfo) => void>(() => {});
export const PartnerNamesContext = createContext<ReadonlyMap<number, string>>(new Map());

export function useShellPageInfo({ detail, count }: ShellPageInfo) {
  const setInfo = useContext(ShellPageInfoContext);
  useLayoutEffect(() => {
    setInfo({ detail, count });
    return () => setInfo({});
  }, [setInfo, detail, count]);
}
