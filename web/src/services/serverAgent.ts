// 相方エージェントの情報（サーバー接続時）。
// 連携状態と遅れの補正はサーバーから読む。お昼はサーバーが判定するので、画面は GET /api/lunch/today を使う
// （lunchContext はモックの値。サーバー接続時のお昼の画面では使わない）。
import type { AgentGateway } from './interfaces';
import { api } from './api';
import { mockAgent } from './mock/mockAgent';
import { nowHHMM } from '@life-support/shared';

export const serverAgent: AgentGateway = {
  status: () => api.agentStatus(),
  lunchContext: () => mockAgent.lunchContext(),
  async tripCorrection(tripId) {
    const v = await api.trip(tripId);
    if (!v.trip.lastCorrectionAt) return null;
    return { delayMin: v.trip.delayMin, correctedAt: nowHHMM(new Date(v.trip.lastCorrectionAt)) };
  },
  // 運行情報はエージェントからサーバーへ送る API が未実装。取得できない扱いにはせず、モックの値を使う
  serviceStatus: (lines) => mockAgent.serviceStatus(lines),
};
