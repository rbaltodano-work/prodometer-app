// A banner shown while changes cannot be saved. The entry point supplies the
// subscription, so this knows nothing about where the data goes.

import { useEffect, useState } from 'react';

export function SaveProblem({ subscribe }: { subscribe: (listener: (problem: string | null) => void) => () => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => subscribe(setProblem), [subscribe]);
  if (!problem) return null;
  return (
    <div className="save-problem note note-error" role="alert">
      {problem}
    </div>
  );
}
