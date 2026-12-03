// 相方エージェント（iPhone側）のモック。
// 画面設定 S7 の「モックの切り替え」から、連携の有無・お昼の状況・遅延を変えられる。
import type { AgentGateway } from '../interfaces';
import type { AgentStatus, LunchContext } from '@life-support/shared';
import { settingsJson } from '../../config/defaultSettings';
import { nowHHMM } from '@life-support/shared';

const KEY = 'lsa-mock-agent-v1';

export interface MockAgentConfig {
  connected: boolean;
  calendarGranted: boolean;
  lunch: LunchContext;
  /** tripId → 遅れ（分） */
  delays: Record<string, number>;
  serviceStatusAvailable: boolean;
}

function initial(): MockAgentConfig {
  const loc = settingsJson.location_sharing ?? '';
  return {
    connected: loc.startsWith('always'),
    calendarGranted: false, // 初回チェック時に iPhone 側で許可を求める（企画書「残っていること」）
    lunch: {
      awayFromHome: true,
      settled: true,
      freeFrom: settingsJson.lunch.window_start,
      freeTo: settingsJson.lunch.window_end,
      hasLunchEvent: false,
      nextEvent: { time: settingsJson.lunch.window_end, title: '打合せ', place: '品川' },
      raining: false,
    },
    delays: {},
    serviceStatusAvailable: true,
  };
}

export function loadMockAgent(): MockAgentConfig {
  try {
    const s = localStorage.getItem(KEY);
    if (s) return { ...initial(), ...JSON.parse(s) };
  } catch {
    /* noop */
  }
  return initial();
}

export function saveMockAgent(cfg: MockAgentConfig): void {
  localStorage.setItem(KEY, JSON.stringify(cfg));
}

export function resetMockAgent(): void {
  localStorage.removeItem(KEY);
}

export const mockAgent: AgentGateway = {
  async status(): Promise<AgentStatus> {
    const c = loadMockAgent();
    return {
      connected: c.connected,
      location: c.connected ? 'always' : 'unknown',
      calendar: c.connected ? (c.calendarGranted ? 'granted' : 'unknown') : 'unknown',
      lastSeen: c.connected ? nowHHMM() : undefined,
    };
  },
  async lunchContext() {
    return loadMockAgent().lunch;
  },
  async tripCorrection(tripId) {
    const c = loadMockAgent();
    if (!c.connected) return null;
    return { delayMin: c.delays[tripId] ?? 0, correctedAt: nowHHMM() };
  },
  async serviceStatus(lines) {
    const c = loadMockAgent();
    if (!c.serviceStatusAvailable) return null;
    const maxDelay = Math.max(0, ...Object.values(c.delays));
    return lines.map((line, i) => ({ line, delayMin: i === 0 ? maxDelay : 0 }));
  },
};
