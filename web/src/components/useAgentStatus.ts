import { useEffect, useState } from 'react';
import type { AgentStatus } from '@life-support/shared';
import { services } from '../services';

export function useAgentStatus(refreshKey: unknown = 0): AgentStatus | null {
  const [s, setS] = useState<AgentStatus | null>(null);
  useEffect(() => {
    services.agent.status().then(setS);
  }, [refreshKey]);
  return s;
}
