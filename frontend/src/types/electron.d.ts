import type { OverlayStatePayload } from '@/lib/interviewOverlay'

export {}

export interface UpdateDownloadPlan {
  fileName: string
  urls: string[]
}

export interface UpdateStatePayload {
  phase: 'idle' | 'checking' | 'available' | 'none' | 'downloading' | 'ready' | 'installing' | 'restarting' | 'error'
  version?: string
  notes?: string
  plan?: UpdateDownloadPlan
  percent?: number
  /** 已下载的安装包路径（Windows .exe / macOS .dmg） */
  installerPath?: string
  /** @deprecated 兼容旧字段：macOS 的 dmg 路径 */
  dmgPath?: string
  platform?: string
  error?: string
  pageUrl?: string
}

declare global {
  interface Window {
    electronAPI?: {
    minimizeWindow: () => Promise<void>
    quitApp: () => Promise<void>
      askFromServerScreen?: (payload?: { override_think_mode?: boolean }) => Promise<unknown>
      testExternalCdpCapture?: (payload?: { port?: number; title?: string; url?: string }) => Promise<{
        ok: boolean
        target?: { id: string; title: string; url: string }
        error?: string
      }>
      selectExternalCdpApp?: () => Promise<{ ok: boolean; path?: string; canceled?: boolean }>
      restartExternalCdpApp?: (payload?: {
        appPath?: string
        port?: number
        title?: string
        url?: string
      }) => Promise<{
        ok: boolean
        target?: { id: string; title: string; url: string }
        error?: string
      }>
      getShortcuts: () => Promise<Record<string, { action: string; key: string; defaultKey: string; label: string; category: string; status?: string }>>
      updateShortcuts: (shortcuts: Array<{ action: string; key: string }>) => Promise<{ ok: boolean; error?: string; shortcuts: Record<string, unknown> }>
      resetShortcuts: () => Promise<{ ok: boolean; error?: string; shortcuts: Record<string, unknown> }>
      syncOverlayWindow?: (payload: Partial<OverlayStatePayload> & { initialize?: boolean }) => Promise<{ ok: boolean; visible: boolean }>
      syncStealthMode?: (payload: { active: boolean; writtenExamMode: boolean }) => Promise<{ ok: boolean }>
      setOverlayInteractive?: (interactive: boolean) => Promise<{ ok: boolean; interactive: boolean }>
      resizeOverlayWindow?: (payload: { width?: number; height?: number }) => Promise<{ ok: boolean; width?: number; height?: number; skipped?: boolean }>
      destroyOverlay?: () => Promise<{ ok: boolean }>
      getOverlayState?: () => Promise<(OverlayStatePayload & { visible: boolean }) | null>
      publishProtectedOverlayFrame?: (frame: {
        id: string
        text: string
        streaming: boolean
        follow: boolean
        fontSize: number
        fontColor: string
        opacity: number
      }) => void
      onOverlayState?: (callback: (payload: Partial<OverlayStatePayload>) => void) => (() => void)
      onShortcuts?: (callback: (payload: Record<string, Record<string, unknown>> | undefined) => void) => (() => void)
      onFocusTabCommand?: (callback: (direction: 'prev' | 'next') => void) => (() => void)
      onOverlayQuestionCommand?: (callback: (direction: 'prev' | 'next') => void) => (() => void)
      onDesktopToast?: (callback: (payload: { message: string; level?: 'info' | 'success' | 'warn' | 'error' } | string) => void) => (() => void)
      onConfigUpdated?: (callback: (payload: Record<string, unknown>) => void) => (() => void)
      getAppVersion?: () => Promise<string>
      getUpdateAutoCheck?: () => Promise<boolean>
      setUpdateAutoCheck?: (enabled: boolean) => Promise<boolean>
      checkForUpdates?: (opts?: { manual?: boolean }) => Promise<void>
      downloadUpdate?: (payload: { plan: UpdateDownloadPlan; version: string }) => Promise<void>
      openUpdateInstaller?: (installerPath: string) => Promise<string>
      installUpdate?: (payload: { installerPath?: string; dmgPath?: string; version?: string }) => Promise<{ ok: boolean; error?: string }>
      openReleasePage?: (pageUrl?: string) => Promise<void>
      skipUpdateVersion?: (version: string) => Promise<void>
      onUpdateState?: (callback: (payload: UpdateStatePayload) => void) => (() => void)
    }
  }
}
