// The colour of the project a screen belongs to, for controls that take on it (the calendar's
// highlights, in ui/DatePicker.tsx). A screen wraps its content in a provider with the
// project's folder colour; a control outside any project sees null and keeps its neutral look.
// A provider given no colour keeps whatever it sits inside.

import { createContext, useContext, type ReactNode } from 'react';
import type { ProjectColor } from '../domain/types';

const Context = createContext<ProjectColor | null>(null);

export function ProjectColorProvider({ color, children }: { color: ProjectColor | null | undefined; children: ReactNode }) {
  const inherited = useContext(Context);
  return <Context.Provider value={color ?? inherited}>{children}</Context.Provider>;
}

export const useProjectColor = () => useContext(Context);
