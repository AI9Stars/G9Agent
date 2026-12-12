import type { SystemNotification } from '../../shared/notifications';
import { productName } from '../../../apps/desktop/src/brand';

export async function notificationWorkerMessage(type: string, value: unknown) {
  if (window.g9agentDesktop || !('serviceWorker' in navigator)) return undefined;
  let registration;
  try { registration = await navigator.serviceWorker.getRegistration(); } catch { return undefined; }
  const worker = registration?.active;
  if (!worker) return undefined;
  return new Promise<any>(resolve => {
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => { channel.port1.close(); resolve(undefined); }, 1500);
    channel.port1.onmessage = event => { clearTimeout(timer); channel.port1.close(); resolve(event.data); };
    try { worker.postMessage({ type, value }, [channel.port2]); }
    catch { clearTimeout(timer); channel.port1.close(); resolve(undefined); }
  });
}

export async function showSystemNotification(payload: SystemNotification) {
  if (window.g9agentDesktop?.showNotification) return window.g9agentDesktop.showNotification(payload);
  if (!('Notification' in window) || Notification.permission !== 'granted') return false;
  const handled = await notificationWorkerMessage('notification:show', payload);
  if (handled !== undefined) return handled;
  const notification = new Notification(payload.title, { body: payload.body, silent: payload.silent,
    icon: '/logo-256.png?v=g9agent3', badge: '/icons/badge.png?v=g9agent3',
    tag: payload.data.reminderId ? `${payload.data.scope}:reminder:${payload.data.reminderId}` : `${payload.data.scope}:${payload.data.sessionId}`,
    requireInteraction: payload.persistent === true, data: payload.data });
  notification.onclick = () => {
    if (payload.data.kind !== 'reminder') notification.close();
    window.focus();
    window.dispatchEvent(new CustomEvent('g9agent:notification-navigate', { detail: payload.data }));
  };
  return true;
}

/** Web/PWA has no global counter. Clear badges left by an older deployment. */
export async function clearWebNotificationBadge() {
  if (window.g9agentDesktop) return;
  document.title = productName(document.documentElement.lang);
  const badge = navigator as Navigator & { clearAppBadge?: () => Promise<void> };
  await badge.clearAppBadge?.();
}
