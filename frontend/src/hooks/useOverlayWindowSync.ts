import { useEffect, useRef } from 'react'
import type { OverlayStatePayload } from '@/lib/interviewOverlay'
import { useUiPrefsStore } from '@/stores/uiPrefsStore'

export function useOverlayWindowSync() {
  const interviewOverlayEnabled = useUiPrefsStore((s) => s.interviewOverlayEnabled)
  const interviewOverlayOpacity = useUiPrefsStore((s) => s.interviewOverlayOpacity)
  const interviewOverlayFontSize = useUiPrefsStore((s) => s.interviewOverlayFontSize)
  const interviewOverlayFontColor = useUiPrefsStore((s) => s.interviewOverlayFontColor)
  const interviewOverlayShowBg = useUiPrefsStore((s) => s.interviewOverlayShowBg)
  const interviewOverlayMode = useUiPrefsStore((s) => s.interviewOverlayMode)
  const interviewOverlayFocusWidthPct = useUiPrefsStore((s) => s.interviewOverlayFocusWidthPct)
  const interviewOverlayFocusHeightPct = useUiPrefsStore((s) => s.interviewOverlayFocusHeightPct)
  const interviewOverlayPromptMaxWidth = useUiPrefsStore((s) => s.interviewOverlayPromptMaxWidth)
  const interviewOverlayPromptAutoFollow = useUiPrefsStore((s) => s.interviewOverlayPromptAutoFollow)
  const interviewOverlayMaxLines = useUiPrefsStore((s) => s.interviewOverlayMaxLines)
  const applyInterviewOverlayState = useUiPrefsStore((s) => s.applyInterviewOverlayState)

  const prevEnabledRef = useRef<boolean | undefined>(undefined)

  useEffect(() => {
    return window.electronAPI?.onOverlayState?.((payload) => {
      if (typeof payload.enabled === 'boolean') prevEnabledRef.current = payload.enabled
      applyInterviewOverlayState(payload)
    })
  }, [applyInterviewOverlayState])

  useEffect(() => {
    if (!window.electronAPI?.syncOverlayWindow) return
    const enabled = useUiPrefsStore.getState().interviewOverlayEnabled

    const payload: Partial<OverlayStatePayload> & { initialize?: boolean } = {
      opacity: interviewOverlayOpacity,
      fontSize: interviewOverlayFontSize,
      fontColor: interviewOverlayFontColor,
      showBg: interviewOverlayShowBg,
      mode: interviewOverlayMode,
      focusWidthPct: interviewOverlayFocusWidthPct,
      focusHeightPct: interviewOverlayFocusHeightPct,
      promptMaxWidth: interviewOverlayPromptMaxWidth,
      promptAutoFollow: interviewOverlayPromptAutoFollow,
      maxLines: interviewOverlayMaxLines,
    }

    if (prevEnabledRef.current === undefined) {
      payload.initialize = true
      payload.enabled = enabled
    } else if (prevEnabledRef.current !== enabled) {
      payload.enabled = enabled
      if (!enabled) payload.visible = false
    }
    prevEnabledRef.current = enabled

    window.electronAPI.syncOverlayWindow(payload).catch(() => {})
  }, [
    interviewOverlayEnabled,
    interviewOverlayOpacity,
    interviewOverlayFontSize,
    interviewOverlayFontColor,
    interviewOverlayShowBg,
    interviewOverlayMode,
    interviewOverlayFocusWidthPct,
    interviewOverlayFocusHeightPct,
    interviewOverlayPromptMaxWidth,
    interviewOverlayPromptAutoFollow,
    interviewOverlayMaxLines,
  ])

  useEffect(() => {
    return () => {
      const destroyOverlay = window.electronAPI?.destroyOverlay
      if (destroyOverlay) {
        destroyOverlay().catch(() => {})
      }
    }
  }, [])
}
