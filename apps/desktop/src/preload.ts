import { contextBridge, ipcRenderer, webFrame, type IpcRendererEvent } from "electron";

import { installWindowChrome } from "./preloadChrome";
import type { DesktopCommand, DesktopMenuState } from "./desktopCommands";
import type { DesktopAppearance } from './appearance';
import type { FilePickerRequest, FilePickerResult } from './filePicker';
import type { NotificationPreferences, SystemNotification } from '../../../ui/shared/notifications';
import type { CompanionActivity, CompanionRead } from '../../../ui/shared/companion';

installWindowChrome(process.platform, ipcRenderer);

// A menu zoom resizes the CSS viewport without changing native window bounds.
let lastZoom = webFrame.getZoomFactor();
window.addEventListener('resize', () => {
  const zoom = webFrame.getZoomFactor();
  if (zoom === lastZoom) return;
  lastZoom = zoom;
  ipcRenderer.send('g9agent:zoom-changed');
});

type RuntimeStatus = {
  phase: string;
  message: string;
  logPath?: string;
  error?: string;
  progress?: number;
  startedAt?: number;
  phaseStartedAt?: number;
};

contextBridge.exposeInMainWorld("g9agentDesktop", {
  platform: process.platform,
  companionEnabled: (value?: boolean) => ipcRenderer.invoke('g9agent:pico-preference', value),
  onCompanionEnabled: (listener: (enabled: boolean) => void) => {
    const receive = (_: IpcRendererEvent, enabled: boolean) => listener(enabled);
    ipcRenderer.on('g9agent:pico-enabled', receive);
    return () => ipcRenderer.off('g9agent:pico-enabled', receive);
  },
  publishCompanion: (activity: CompanionActivity | null) => ipcRenderer.invoke('g9agent:pico-activity', activity),
  onCompanionRead: (listener: (results: CompanionRead[], scope: string) => void) => {
    const receive = (_: IpcRendererEvent, results: CompanionRead[], scope: string) => listener(results, scope);
    ipcRenderer.on('g9agent:pico-read', receive);
    return () => ipcRenderer.off('g9agent:pico-read', receive);
  },
  onCompanionSubmit: (submit: (text: string, scope: string) => boolean) => {
    const receive = (_: IpcRendererEvent, id: string, text: string, scope: string) => {
      let success = false;
      try { success = submit(text, scope); }
      finally { void ipcRenderer.invoke('g9agent:pico-result', id, success).catch(() => {}); }
    };
    ipcRenderer.on('g9agent:pico-submit', receive);
    return () => ipcRenderer.off('g9agent:pico-submit', receive);
  },
  reconcileSystemNotifications: (value: { scope: string; ids: string[] }) => ipcRenderer.invoke('g9agent:notification-reconcile', value),
  dismissSystemNotification: (value: { scope: string; id: string }) => ipcRenderer.invoke('g9agent:notification-dismiss', value),
  onSystemNotificationDismiss: (callback: (value: { scope: string; id: string }) => void) => {
    const listener = (_event: IpcRendererEvent, value: { scope: string; id: string }) => callback(value);
    ipcRenderer.on('g9agent:notification-dismissed', listener);
    return () => ipcRenderer.off('g9agent:notification-dismissed', listener);
  },
  getUninstallStatus: () => ipcRenderer.invoke('g9agent:uninstall-status') as Promise<{ supported: boolean }>,
  uninstall: () => ipcRenderer.invoke('g9agent:uninstall') as Promise<{ canceled: boolean }>,
  getNotificationStatus: () => ipcRenderer.invoke('g9agent:notification-status'),
  setNotificationPreferences: (value: NotificationPreferences) => ipcRenderer.invoke('g9agent:notification-preferences', value),
  showNotification: (value: SystemNotification) => ipcRenderer.invoke('g9agent:notification-show', value),
  recordTaskReminder: (value: SystemNotification) => ipcRenderer.invoke('g9agent:notification-reminder', value),
  setNotificationScope: (scope: string | null) => ipcRenderer.invoke('g9agent:notification-scope', scope),
  openNotificationSettings: () => ipcRenderer.invoke('g9agent:notification-settings'),
  onNotificationNavigate: (callback: (data: SystemNotification['data']) => void) => {
    const listener = (_event: IpcRendererEvent, data: SystemNotification['data']) => callback(data);
    ipcRenderer.on('g9agent:notification-navigate', listener);
    return () => ipcRenderer.off('g9agent:notification-navigate', listener);
  },
  // Zoom roles in the application menu drive these; the renderer polls the
  // factor on window resize to show transient feedback (webFrame has no events).
  getZoomFactor: () => webFrame.getZoomFactor(),
  resetZoom: () => {
    webFrame.setZoomLevel(0);
  },
  setMenuState: (state: DesktopMenuState) => ipcRenderer.invoke("g9agent:menu-state", state),
  onCommand: (callback: (command: DesktopCommand) => void) => {
    const listener = (_event: IpcRendererEvent, command: DesktopCommand) => callback(command);
    ipcRenderer.on("g9agent:command", listener);
    return () => ipcRenderer.off("g9agent:command", listener);
  },
  getLayout: () => ipcRenderer.invoke('g9agent:get-layout'),
  setLayout: (patch: Record<string, string>) => ipcRenderer.invoke('g9agent:set-layout', patch),
  getAppearance: () => ipcRenderer.sendSync("g9agent:get-appearance") as DesktopAppearance | null,
  getAppearanceCapabilities: () => ipcRenderer.invoke('g9agent:appearance-capabilities') as Promise<{ hardwareAcceleration: boolean }>,
  setAppearance: (value: Partial<DesktopAppearance>) => ipcRenderer.invoke("g9agent:set-appearance", value),
  saveAppearanceImage: (bytes: Uint8Array) => ipcRenderer.invoke('g9agent:save-appearance-image', bytes),
  readAppearanceImage: (id: string) => ipcRenderer.invoke('g9agent:read-appearance-image', id),
  deleteAppearanceImage: (id: string) => ipcRenderer.invoke('g9agent:delete-appearance-image', id),
  checkUpdates: () => ipcRenderer.invoke("g9agent:update-check"),
  getUpdateStatus: () => ipcRenderer.invoke("g9agent:update-status"),
  startUpdate: () => ipcRenderer.invoke("g9agent:update-start"),
  cancelUpdate: () => ipcRenderer.invoke("g9agent:update-cancel"),
  pauseUpdate: () => ipcRenderer.invoke("g9agent:update-pause"),
  resumeUpdate: () => ipcRenderer.invoke("g9agent:update-resume"),
  getRuntimeInfo: () => ipcRenderer.invoke("g9agent:get-runtime-info"),
  getRuntimeStatus: () => ipcRenderer.sendSync('g9agent:get-runtime-status') as RuntimeStatus | null,
  saveRuntimeLogs: () => ipcRenderer.invoke('g9agent:save-runtime-logs') as Promise<{ canceled: boolean }>,
  getAboutInfo: () => ipcRenderer.invoke("g9agent:about-info"),
  onRuntimeStatus: (callback: (status: RuntimeStatus) => void) => {
    const listener = (_event: IpcRendererEvent, status: RuntimeStatus) => callback(status);
    ipcRenderer.on("g9agent:runtime-status", listener);
    return () => ipcRenderer.off("g9agent:runtime-status", listener);
  },
  retryRuntime: () => ipcRenderer.invoke("g9agent:retry-runtime"),
  openRuntimeLog: () => ipcRenderer.invoke("g9agent:open-runtime-log"),
  pickFolder: (initialPath?: string) => ipcRenderer.invoke('g9agent:pick-folder', initialPath) as Promise<string | null>,
  pickSshIdentity: () => ipcRenderer.invoke('g9agent:pick-ssh-identity') as Promise<string | null>,
  openDirectory: (directory: string) => ipcRenderer.invoke('g9agent:open-directory', directory) as Promise<boolean>,
  pickFiles: (request: FilePickerRequest) => ipcRenderer.invoke('g9agent:pick-files', request) as Promise<FilePickerResult>,
});
