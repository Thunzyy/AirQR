import { createContext, useContext, useLayoutEffect, type RefObject } from 'react';

type BackAction = () => void;

export const TabBackContext = createContext<RefObject<BackAction | null> | null>(null);

// Only the mounted detail view handles a second press on the active tab.
export function useTabBack(action: BackAction | null) {
  const backRef = useContext(TabBackContext);
  useLayoutEffect(() => {
    if (!backRef || !action) return;
    backRef.current = action;
    return () => {
      if (backRef.current === action) backRef.current = null;
    };
  }, [action, backRef]);
}
