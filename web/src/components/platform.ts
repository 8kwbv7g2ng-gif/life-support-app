// 端末の状態（ホーム画面に追加済みか・通知の許可）
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return window.matchMedia?.('(display-mode: standalone)').matches || nav.standalone === true;
}

export function isIOS(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent);
}

export type PermissionState = NotificationPermission | 'unsupported';
export function notificationPermission(): PermissionState {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}

/** 必ずボタン操作から呼ぶ（iPhone ではユーザー操作がないと許可を求められない） */
export async function requestNotificationPermission(): Promise<PermissionState> {
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.requestPermission();
}

export const PERMISSION_LABEL: Record<PermissionState, string> = {
  granted: '許可済み',
  denied: '拒否',
  default: '未設定',
  unsupported: 'この環境では使えません',
};
