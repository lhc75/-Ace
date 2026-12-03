import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import { useInterviewWS } from '@/hooks/useInterviewWS'
import { applyStoredColorSchemeToDocument, COLOR_SCHEME_STORAGE_KEY } from '@/lib/colorScheme'
import { api, getErrorMessage } from '@/lib/api'
import {
  isInterviewOverlayStorageKey,
  warnInterviewOverlaySyncIssue,
} from '@/lib/interviewOverlay'
import { getShortcutDisplay } from '@/lib/shortcuts'
import { useInterviewStore } from '@/stores/configStore'
import { useShortcutsStore } from '@/stores/shortcutsStore'
import { useUiPrefsStore } from '@/stores/uiPrefsStore'

type FocusTabPane = {
  key: string
  label: string
  content: string
  isGenerating?: boolean
}

const FOCUS_TAB_CACHE_LIMIT = 20
const FOCUS_TEXT_COLOR = '#263241'

const OVERLAY_MARKDOWN_COMPONENTS: Components = {
  a({ children }) {
    return <span>{children}</span>
  },
  pre({ children }) {
    return <pre className="ov-code-block">{children}</pre>
  },
  code({ className, children }) {
    return <code className={className ? `ov-code ${className}` : 'ov-code'}>{children}</code>
  },
}

export default function InterviewOverlay({ protectedPresentation = false }: { protectedPresentation?: boolean } = {}) {
  const qaPairs = useInterviewStore((s) => s.qaPairs)
  const streamingIds = useInterviewStore((s) => s.streamingIds)
  const isRecording = useInterviewStore((s) => s.isRecording)
  const clearSession = useInterviewStore((s) => s.clearSession)
  const setToastMessage = useInterviewStore((s) => s.setToastMessage)
  const config = useInterviewStore((s) => s.config)
  const setConfig = useInterviewStore((s) => s.setConfig)
  const shortcuts = useShortcutsStore((s) => s.shortcuts)
  const setShortcuts = useShortcutsStore((s) => s.setShortcuts)
  const isExamMode = config?.written_exam_mode === true
  const enabled = useUiPrefsStore((s) => s.interviewOverlayEnabled)
  const opacity = useUiPrefsStore((s) => s.interviewOverlayOpacity)
  const fontSize = useUiPrefsStore((s) => s.interviewOverlayFontSize)
  const fontColor = useUiPrefsStore((s) => s.interviewOverlayFontColor)
  const overlayMode = useUiPrefsStore((s) => s.interviewOverlayMode)
  const maxLines = useUiPrefsStore((s) => s.interviewOverlayMaxLines)
  const overlayPromptMaxWidth = useUiPrefsStore((s) => s.interviewOverlayPromptMaxWidth)
  const overlayPromptAutoFollow = useUiPrefsStore((s) => s.interviewOverlayPromptAutoFollow)
  const overlayVisible = useUiPrefsStore((s) => s.interviewOverlayVisible)
  const syncPrefs = useUiPrefsStore((s) => s.syncInterviewOverlayPrefs)
  const applyState = useUiPrefsStore((s) => s.applyInterviewOverlayState)
  const hasOverlayVisibilityIpc = Boolean(window.electronAPI?.getOverlayState || window.electronAPI?.onOverlayState)
  useInterviewWS(enabled && (overlayVisible || !hasOverlayVisibilityIpc))
  const [activeFocusTabsByQaId, setActiveFocusTabsByQaId] = useState<Record<string, string>>({})
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [reviewQaId, setReviewQaId] = useState<string | null>(null)
  const [liveFocusQaId, setLiveFocusQaId] = useState<string | null>(null)
  const busyActionRef = useRef<string | null>(null)
  const pinnedFocusTabsByQaIdRef = useRef<Record<string, boolean>>({})

  // The overlay is a standalone entry point (it does not mount App's
  // useAppBootstrap hook), so it must hydrate config itself. Without this,
  // a second Electron window stays in interview mode even while the main
  // window has switched to written-exam mode.
  useEffect(() => {
    let active = true
    api.getConfig()
      .then((nextConfig) => {
        if (active) setConfig(nextConfig)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [setConfig])

  // 笔试隐身时悬浮窗默认鼠标穿透（点击落到考试窗口不抢焦点）。光标进入面板本体即
  // 通知主进程临时放行点击，离开再恢复穿透——让拖动/按钮/滚动与"不抢焦点"兼得。
  // 悬浮窗是非激活 panel，点击它不会让考试窗口失去 key 焦点。
  const stealthActive = isExamMode && isRecording
  const overlayInteractiveRef = useRef(false)
  const setOverlayInteractive = useCallback((interactive: boolean) => {
    if (!window.electronAPI?.setOverlayInteractive) return
    if (overlayInteractiveRef.current === interactive) return
    overlayInteractiveRef.current = interactive
    window.electronAPI.setOverlayInteractive(interactive).catch(() => {})
  }, [])
  const handleShellEnter = useCallback(() => {
    if (stealthActive) setOverlayInteractive(true)
  }, [stealthActive, setOverlayInteractive])
  const handleShellLeave = useCallback(() => {
    setOverlayInteractive(false)
  }, [setOverlayInteractive])

  const latestQa = useMemo(() => {
    if (streamingIds.length > 0) {
      const currentId = streamingIds[streamingIds.length - 1]
      const active = qaPairs.find((item) => item.id === currentId)
      if (active) return active
    }
    return qaPairs[qaPairs.length - 1] ?? null
  }, [qaPairs, streamingIds])
  const liveFocusQa = useMemo(
    () => (liveFocusQaId ? qaPairs.find((item) => item.id === liveFocusQaId) : null),
    [liveFocusQaId, qaPairs],
  )
  const displayedQa = useMemo(
    () => (reviewQaId ? qaPairs.find((item) => item.id === reviewQaId) : null) ?? liveFocusQa ?? latestQa,
    [latestQa, liveFocusQa, qaPairs, reviewQaId],
  )
  const displayedQaIndex = displayedQa ? qaPairs.findIndex((item) => item.id === displayedQa.id) : -1
  const isReviewingHistory = Boolean(reviewQaId && displayedQa)

  const answerOnly = protectedPresentation || overlayMode !== 'focus'
  const answer = displayedQa?.answer ?? ''
  const answerText =
    displayedQa?.status === 'cancelled'
      ? (answerOnly ? '' : '上一条回答已取消')
      : displayedQa?.status === 'error'
        ? (answerOnly ? '' : `保存失败: ${displayedQa.errorMessage || '未知原因'}`)
        : (protectedPresentation ? answer : answer.trim())
          || (!answerOnly && displayedQa ? (displayedQa.isThinking ? '思考中…' : '正在组织回答…') : '')
  const isStreaming = displayedQa ? streamingIds.includes(displayedQa.id) : false
  const hasContent = answerOnly ? Boolean(answerText.trim()) : Boolean(displayedQa)
  const showOverlayShell = enabled && (!answerOnly || hasContent)

  // 面板消失时也复位鼠标穿透，避免等待 mouseleave。
  useEffect(() => {
    if (!stealthActive || !showOverlayShell) setOverlayInteractive(false)
    return () => setOverlayInteractive(false)
  }, [stealthActive, showOverlayShell, setOverlayInteractive])

  const liveGeneratingQa = useMemo(
    () => qaPairs.find((item) => item.id !== displayedQa?.id && streamingIds.includes(item.id)) ?? null,
    [displayedQa?.id, qaPairs, streamingIds],
  )
  const focusTabs = useMemo(
    () => buildFocusTabs(answerText, displayedQa?.question ?? '', isStreaming),
    [answerText, displayedQa?.question, isStreaming],
  )
  const displayedQaKey = displayedQa?.id ?? '__empty__'
  const retainedFocusQaIds = useMemo(
    () => getRetainedFocusQaIds(qaPairs.map((item) => item.id), displayedQa?.id ?? null, streamingIds),
    [displayedQa?.id, qaPairs, streamingIds],
  )
  const activeFocusTab = activeFocusTabsByQaId[displayedQaKey] ?? focusTabs[0]?.key ?? 'answer'
  const activeSection = focusTabs.find((tab) => tab.key === activeFocusTab) ?? focusTabs[0]

  const overlayAnswerSlice = useMemo(() => sliceMaxLines(answerText, maxLines), [answerText, maxLines])

  const answerScrollRef = useRef<HTMLDivElement | null>(null)
  const answerAutoFollowRef = useRef(true)
  const updateAnswerAutoFollow = useCallback(() => {
    if (overlayMode === 'prompt' && !overlayPromptAutoFollow) {
      answerAutoFollowRef.current = false
      return
    }
    const el = answerScrollRef.current
    if (!el) return
    answerAutoFollowRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 28
  }, [overlayMode, overlayPromptAutoFollow])

  useEffect(() => {
    answerAutoFollowRef.current = overlayMode !== 'prompt' || overlayPromptAutoFollow
  }, [displayedQaKey, overlayMode, activeFocusTab, overlayPromptAutoFollow])

  useLayoutEffect(() => {
    if (!isStreaming) return
    if (overlayMode === 'prompt' && !overlayPromptAutoFollow) return
    const el = answerScrollRef.current
    if (!el) return
    if (!answerAutoFollowRef.current) return
    el.scrollTop = el.scrollHeight
  }, [answerText, activeFocusTab, isStreaming, overlayMode, overlayPromptAutoFollow])

  useLayoutEffect(() => {
    if (!enabled || !overlayVisible || overlayMode !== 'prompt') return
    const el = answerScrollRef.current
    if (!el) return
    const contentEl = el.querySelector<HTMLElement>('.ov-answer-stack')
      ?? el.querySelector<HTMLElement>('.ov-markdown')
      ?? el
    const widthEl = contentEl.querySelector<HTMLElement>('.ov-markdown') ?? contentEl
    const contentWidth = Math.ceil(Math.max(
      widthEl.scrollWidth,
      widthEl.getBoundingClientRect().width,
    ))
    const contentHeight = Math.ceil(Math.max(
      contentEl.scrollHeight,
      contentEl.getBoundingClientRect().height,
    ))
    // 有内容时按内容宽度自适应 (上限 promptMaxWidth); 无内容时直接用 promptMaxWidth,
    // 避免开窗瞬间被空内容收窄成最小宽、再随答案流式撑开的视觉跳变。
    const targetWidth = hasContent ? Math.min(overlayPromptMaxWidth, contentWidth + 16) : overlayPromptMaxWidth
    const nextWidth = Math.max(180, targetWidth)
    const nextHeight = Math.max(72, Math.min(420, contentHeight + 12))
    window.electronAPI?.resizeOverlayWindow?.({ width: nextWidth, height: nextHeight })?.catch(() => {})
  }, [answerText, enabled, fontSize, hasContent, maxLines, overlayMode, overlayAnswerSlice.text, overlayPromptMaxWidth, overlayVisible])

  const refreshShortcuts = useCallback(() => {
    window.electronAPI?.getShortcuts?.()
      .then((nextShortcuts) => { setShortcuts(nextShortcuts) })
      .catch(() => {})
  }, [setShortcuts])

  useEffect(() => {
    document.documentElement.classList.add('overlay-window')
    document.body.classList.add('overlay-window')
    applyStoredColorSchemeToDocument()

    const fontHref = 'https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,500;0,9..40,600&family=JetBrains+Mono:wght@400;500&display=swap'
    let link = document.querySelector<HTMLLinkElement>(`link[href="${fontHref}"]`)
    if (!link) {
      link = document.createElement('link')
      link.rel = 'stylesheet'
      link.href = fontHref
      document.head.appendChild(link)
    }

    return () => {
      document.documentElement.classList.remove('overlay-window')
      document.body.classList.remove('overlay-window')
    }
  }, [])

  useEffect(() => {
    syncPrefs()
    let active = true
    let receivedState = false
    const removeOverlayListener = window.electronAPI?.onOverlayState?.((payload) => {
      receivedState = true
      applyState(payload, { persist: false })
    })
    window.electronAPI?.getOverlayState?.()
      .then((payload) => {
        if (active && !receivedState && payload) applyState(payload, { persist: false })
      })
      .catch((error) => { warnInterviewOverlaySyncIssue('bootstrap overlay state', error) })
    refreshShortcuts()

    const onStorage = (event: StorageEvent) => {
      if (!event.key || event.key === COLOR_SCHEME_STORAGE_KEY) applyStoredColorSchemeToDocument()
      if (!hasOverlayVisibilityIpc && (!event.key || isInterviewOverlayStorageKey(event.key))) syncPrefs()
    }
    window.addEventListener('storage', onStorage)
    const removeShortcutsListener = window.electronAPI?.onShortcuts?.((nextShortcuts) => { setShortcuts(nextShortcuts) })
    return () => {
      active = false
      window.removeEventListener('storage', onStorage)
      removeOverlayListener?.()
      removeShortcutsListener?.()
    }
  }, [applyState, hasOverlayVisibilityIpc, refreshShortcuts, setShortcuts, syncPrefs])

  const suppressMouseSelection = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault()
    const selection = window.getSelection?.()
    if (selection && selection.rangeCount > 0) {
      selection.removeAllRanges()
    }
  }, [])

  const suppressToolbarMouseDown = useCallback((event: React.MouseEvent<HTMLElement>) => {
    event.preventDefault()
  }, [])

  const runOverlayAction = useCallback(async (action: 'screen' | 'cancel' | 'clear' | 'hide') => {
    if (busyActionRef.current) return
    busyActionRef.current = action
    setBusyAction(action)
    try {
      if (action === 'screen') {
        if (useInterviewStore.getState().isPaused) {
          setToastMessage('当前已暂停，请继续后再截图审题')
          return
        }
        await api.askFromServerScreen()
        setReviewQaId(null)
        setToastMessage('已提交截图审题')
      } else if (action === 'cancel') {
        await api.cancelAsk()
        setToastMessage('已取消生成')
      } else if (action === 'clear') {
        await api.clear()
        clearSession()
        setToastMessage('已清空')
      } else {
        await window.electronAPI?.syncOverlayWindow?.({ visible: false })
      }
    } catch (error) {
      setToastMessage(getErrorMessage(error, '操作失败'))
    } finally {
      busyActionRef.current = null
      setBusyAction(null)
    }
  }, [clearSession, setToastMessage])

  useEffect(() => {
    if (reviewQaId && !qaPairs.some((item) => item.id === reviewQaId)) {
      setReviewQaId(null)
    }
  }, [qaPairs, reviewQaId])

  useEffect(() => {
    if (reviewQaId) return
    setLiveFocusQaId((current) => {
      const currentStillLive = Boolean(
        current
        && streamingIds.includes(current)
        && qaPairs.some((item) => item.id === current),
      )
      if (currentStillLive) return current
      return latestQa?.id ?? null
    })
  }, [latestQa?.id, qaPairs, reviewQaId, streamingIds])

  useEffect(() => {
    setActiveFocusTabsByQaId((current) => {
      const next = pruneFocusTabCache(current, retainedFocusQaIds)
      return next === current ? current : next
    })

    const pinnedTabs = pinnedFocusTabsByQaIdRef.current
    for (const qaId of Object.keys(pinnedTabs)) {
      if (!retainedFocusQaIds.has(qaId)) delete pinnedTabs[qaId]
    }
  }, [retainedFocusQaIds])

  useEffect(() => {
    if (!focusTabs.length) return
    if (!focusTabs.some((tab) => tab.key === activeFocusTab)) {
      pinnedFocusTabsByQaIdRef.current[displayedQaKey] = false
      setActiveFocusTabsByQaId((current) => {
        if (current[displayedQaKey] === focusTabs[0].key) return current
        return pruneFocusTabCache({ ...current, [displayedQaKey]: focusTabs[0].key }, retainedFocusQaIds)
      })
      return
    }
    if (isStreaming && !pinnedFocusTabsByQaIdRef.current[displayedQaKey]) {
      const latestGeneratingTab = [...focusTabs].reverse().find((tab) => tab.isGenerating)
      if (latestGeneratingTab && latestGeneratingTab.key !== activeFocusTab) {
        setActiveFocusTabsByQaId((current) => ({
          ...pruneFocusTabCache(current, retainedFocusQaIds),
          ...(retainedFocusQaIds.has(displayedQaKey) ? { [displayedQaKey]: latestGeneratingTab.key } : {}),
        }))
      }
    }
  }, [activeFocusTab, displayedQaKey, focusTabs, isStreaming, retainedFocusQaIds])

  const moveFocusTab = useCallback((direction: 'prev' | 'next') => {
    pinnedFocusTabsByQaIdRef.current[displayedQaKey] = true
    setActiveFocusTabsByQaId((currentTabs) => {
      if (!focusTabs.length) return currentTabs
      const current = currentTabs[displayedQaKey] ?? focusTabs[0]?.key ?? 'answer'
      const currentIndex = Math.max(0, focusTabs.findIndex((tab) => tab.key === current))
      const delta = direction === 'next' ? 1 : -1
      const nextIndex = (currentIndex + delta + focusTabs.length) % focusTabs.length
      const nextKey = focusTabs[nextIndex]?.key ?? current
      return pruneFocusTabCache({ ...currentTabs, [displayedQaKey]: nextKey }, retainedFocusQaIds)
    })
  }, [displayedQaKey, focusTabs, retainedFocusQaIds])

  const moveOverlayQuestion = useCallback((direction: 'prev' | 'next') => {
    if (qaPairs.length < 2) return
    // Functional update so rapid successive next/prev (one act / one key-repeat
    // burst) advances from the latest pin, not a stale closure.
    setReviewQaId((currentReviewId) => {
      const baseId = currentReviewId ?? displayedQa?.id ?? latestQa?.id ?? qaPairs[qaPairs.length - 1]?.id
      const currentIndex = Math.max(0, qaPairs.findIndex((item) => item.id === baseId))
      const delta = direction === 'next' ? 1 : -1
      const nextIndex = Math.max(0, Math.min(qaPairs.length - 1, currentIndex + delta))
      const nextId = qaPairs[nextIndex]?.id ?? baseId
      // Clear pin when landing on the true latest so live auto-follow resumes.
      // Also retarget liveFocus: an older still-streaming liveFocus would otherwise
      // keep currentStillLive and snap the view away from the latest item.
      const latestId = latestQa?.id ?? qaPairs[qaPairs.length - 1]?.id
      if (nextId === latestId) {
        queueMicrotask(() => {
          setLiveFocusQaId(latestId ?? null)
        })
        return null
      }
      return nextId
    })
  }, [displayedQa?.id, latestQa?.id, qaPairs])

  useEffect(() => {
    return window.electronAPI?.onFocusTabCommand?.((direction) => { moveFocusTab(direction) })
  }, [moveFocusTab])

  useEffect(() => {
    return window.electronAPI?.onOverlayQuestionCommand?.((direction) => { moveOverlayQuestion(direction) })
  }, [moveOverlayQuestion])

  const protectedText = overlayMode === 'focus' && activeSection
    ? sliceMaxLines(activeSection.content, maxLines).text
    : overlayAnswerSlice.text
  useEffect(() => {
    if (!protectedPresentation) return
    window.electronAPI?.publishProtectedOverlayFrame?.({
      id: overlayMode === 'focus' ? `${displayedQaKey}:${activeFocusTab}` : displayedQaKey,
      text: enabled && overlayVisible && hasContent ? protectedText : '',
      streaming: isStreaming,
      follow: overlayMode !== 'prompt' || overlayPromptAutoFollow,
      fontSize,
      fontColor,
      opacity,
    })
  }, [activeFocusTab, displayedQaKey, enabled, fontColor, fontSize, hasContent, isStreaming, opacity,
    overlayMode, overlayPromptAutoFollow, overlayVisible, protectedPresentation, protectedText])

  if (protectedPresentation) return null

  if (!enabled) {
    return <div className="h-screen w-screen bg-transparent" />
  }

  const answerFontSize = Math.max(12, fontSize)
  const shellClass = `ov-shell ${overlayMode === 'focus' ? 'ov-shell--focus' : overlayMode === 'prompt' ? 'ov-shell--nobg' : 'ov-shell--bg'}`
  const focusSurfaceAlpha = Math.max(0.01, Math.min(0.95, opacity))
  const focusShellStyle = {
    '--ov-focus-bg-alpha': String(focusSurfaceAlpha),
    '--ov-focus-toolbar-alpha': String(Math.max(0.08, Math.min(0.42, focusSurfaceAlpha * 0.48))),
    '--ov-focus-tabs-alpha': String(Math.max(0.12, Math.min(0.58, focusSurfaceAlpha * 0.7))),
    '--ov-focus-key-alpha': String(Math.max(0.2, Math.min(0.76, focusSurfaceAlpha * 0.86))),
  } as CSSProperties
  const promptShellStyle = {
    color: fontColor,
    '--ov-prompt-opacity': opacity,
    '--ov-prompt-max-width': `${Math.max(164, overlayPromptMaxWidth - 16)}px`,
  } as CSSProperties
  const focusTools = [
    { key: 'screen' as const, label: '截图审题', shortcut: shortcuts.askFromServerScreen?.key },
    { key: 'cancel' as const, label: '取消生成', shortcut: shortcuts.cancelAnswer?.key },
    { key: 'clear' as const, label: '清空重来', shortcut: shortcuts.hardClearSession?.key },
    { key: 'hide' as const, label: '隐藏面板', shortcut: shortcuts.toggleInterviewOverlay?.key },
  ]

  const standbyHint = isRecording
    ? (isExamMode ? '笔试中…' : '正在聆听…')
    : (isExamMode ? '点击开始笔试' : '等待面试开始')

  if (overlayMode === 'focus') {
    return (
      <div className="ov-root ov-root--focus">
        <div
          className={shellClass}
          style={focusShellStyle}
          onMouseDown={suppressMouseSelection}
          onMouseEnter={handleShellEnter}
          onMouseLeave={handleShellLeave}
        >
          <div className="ov-grip" aria-hidden />
          <div className="ov-focus-toolbar" aria-label="专注面板工具">
            {focusTools.map((tool) => (
              <button
                key={tool.key}
                type="button"
                disabled={Boolean(busyAction)}
                className={`ov-focus-tool ${busyAction === tool.key ? 'ov-focus-tool--busy' : ''}`}
                onMouseDown={suppressToolbarMouseDown}
                onClick={() => runOverlayAction(tool.key)}
              >
                <span>{busyAction === tool.key ? '处理中…' : tool.label}</span>
                {tool.shortcut && <kbd>{getShortcutDisplay(tool.shortcut)}</kbd>}
              </button>
            ))}
          </div>

          <div className="ov-focus-tabs" aria-label="答案分区">
            {focusTabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                className={`ov-focus-tab ${tab.key === activeFocusTab ? 'ov-focus-tab--active' : ''} ${tab.isGenerating ? 'ov-focus-tab--forming' : ''}`}
                aria-pressed={tab.key === activeFocusTab}
                onMouseDown={suppressToolbarMouseDown}
                onClick={() => {
                  pinnedFocusTabsByQaIdRef.current[displayedQaKey] = true
                  setActiveFocusTabsByQaId((current) => (
                    pruneFocusTabCache({ ...current, [displayedQaKey]: tab.key }, retainedFocusQaIds)
                  ))
                }}
              >
                {tab.label}
              </button>
            ))}
            <span className="ov-focus-tab-keys" aria-hidden>
              <span>切换分区</span>
              <kbd>{getShortcutDisplay(shortcuts.focusPrevTab?.key ?? 'CommandOrControl+Left')}</kbd>
              <kbd>{getShortcutDisplay(shortcuts.focusNextTab?.key ?? 'CommandOrControl+Right')}</kbd>
            </span>
          </div>
          {displayedQa && (
            <div className="ov-focus-question-strip" aria-label="题目导航">
              {/* 专注面板同样隐藏笔试模式下的“当前 n/n”计数，只保留题干与快捷键提示 */}
              {!isExamMode && (
                <span>{isReviewingHistory ? '回看' : '当前'} {displayedQaIndex + 1}/{qaPairs.length || 1}</span>
              )}
              <strong>{displayedQa.question}</strong>
              {liveGeneratingQa && (
                <span className="ov-focus-live-hint" title={liveGeneratingQa.question}>
                  新答案生成中
                </span>
              )}
              <span aria-hidden>
                <span className="ov-focus-key-label">切换题目</span>
                <kbd>{getShortcutDisplay(shortcuts.overlayPrevQuestion?.key ?? 'CommandOrControl+Up')}</kbd>
                <kbd>{getShortcutDisplay(shortcuts.overlayNextQuestion?.key ?? 'CommandOrControl+Down')}</kbd>
              </span>
            </div>
          )}

          <div
            ref={answerScrollRef}
            className="ov-focus-content"
            style={{ fontSize: `${answerFontSize}px`, color: FOCUS_TEXT_COLOR }}
            onScroll={updateAnswerAutoFollow}
            onWheel={(event) => {
              event.currentTarget.scrollTop += event.deltaY
            }}
          >
            {hasContent ? (
              <div className="ov-focus-active-pane" key={`${displayedQaKey}:${activeSection.key}`}>
                <FocusSection
                  title={activeSection.label}
                  section={sliceMaxLines(activeSection.content, maxLines)}
                  muted={!activeSection.content.trim()}
                  emptyHint={activeSection.isGenerating ? '正在生成这个分区…' : '当前回答还没有拆出这个分区。'}
                />
                {isStreaming && <span className="ov-caret" />}
              </div>
            ) : (
              <span className="ov-standby-hint" style={{ fontSize: `${answerFontSize}px` }}>
                {standbyHint}
              </span>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div
      className={`ov-root ${overlayMode === 'prompt' ? 'ov-root--prompt' : ''}`}
      style={showOverlayShell ? undefined : { visibility: 'hidden' }}
    >
      <div
        className={shellClass}
        style={overlayMode === 'prompt' ? promptShellStyle : { opacity, color: fontColor }}
        onMouseEnter={handleShellEnter}
        onMouseLeave={handleShellLeave}
      >
        <div className="ov-grip" aria-hidden />

        <div
          ref={answerScrollRef}
          className="ov-content ov-answer"
          style={{ fontSize: `${answerFontSize}px` }}
          onMouseDown={suppressMouseSelection}
          onScroll={updateAnswerAutoFollow}
          onWheel={(event) => {
            event.currentTarget.scrollTop += event.deltaY
          }}
        >
          {hasContent && (
            <div className="ov-answer-stack">
              <OverlayMarkdown content={overlayAnswerSlice.text} />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function getRetainedFocusQaIds(qaIds: string[], displayedQaId: string | null, streamingQaIds: string[]) {
  const liveQaIds = new Set(qaIds)
  const seen = new Set<string>()
  const add = (qaId: string | null | undefined) => {
    if (!qaId || seen.has(qaId) || !liveQaIds.has(qaId) || seen.size >= FOCUS_TAB_CACHE_LIMIT) return
    seen.add(qaId)
  }

  add(displayedQaId)
  for (let i = streamingQaIds.length - 1; i >= 0 && seen.size < FOCUS_TAB_CACHE_LIMIT; i -= 1) {
    add(streamingQaIds[i])
  }
  for (let i = qaIds.length - 1; i >= 0 && seen.size < FOCUS_TAB_CACHE_LIMIT; i -= 1) {
    add(qaIds[i])
  }
  return seen
}

function pruneFocusTabCache<T>(cache: Record<string, T>, retainedQaIds: Set<string>) {
  let changed = false
  const next: Record<string, T> = {}
  for (const [qaId, value] of Object.entries(cache)) {
    if (retainedQaIds.has(qaId)) {
      next[qaId] = value
    } else {
      changed = true
    }
  }
  return changed ? next : cache
}

function sliceMaxLines(text: string, maxLines: number): { text: string; omitted: boolean } {
  if (maxLines <= 0) return { text, omitted: false }
  const lines = text.split('\n')
  if (lines.length <= maxLines) return { text, omitted: false }
  const start = Math.max(0, lines.length - maxLines)
  const tail = lines.slice(start)
  const openFence = getOpenMarkdownFenceAt(lines.slice(0, start))
  if (openFence) tail.unshift(openFence)
  return { text: tail.join('\n'), omitted: true }
}

function getOpenMarkdownFenceAt(lines: string[]) {
  let openFence = ''
  let openFenceMarker = ''
  for (const line of lines) {
    const fence = parseMarkdownFenceLine(line)
    if (!fence) continue
    const marker = fence.marker
    if (!openFence) {
      openFence = fence.opener
      openFenceMarker = marker
    } else if (isClosingMarkdownFence(marker, openFenceMarker)) {
      openFence = ''
      openFenceMarker = ''
    }
  }
  return openFence
}

function parseMarkdownFenceLine(line: string): { marker: string; opener: string } | null {
  const match = line.match(/^\s{0,3}(```+|~~~+)(.*)$/)
  if (!match) return null
  return {
    marker: match[1],
    opener: `${match[1]}${match[2] ?? ''}`.trimEnd(),
  }
}

function isClosingMarkdownFence(marker: string, openMarker: string) {
  return marker[0] === openMarker[0] && marker.length >= openMarker.length
}

function buildFocusTabs(answerText: string, question: string, isStreaming: boolean): FocusTabPane[] {
  const sections = parseMarkdownFocusSections(answerText)
  if (sections.length) {
    return sections.map((section, index) => ({
      key: `section-${index}`,
      label: section.label,
      content: section.content,
      isGenerating: isStreaming && index === sections.length - 1,
    }))
  }

  const body = answerText.trim()
  if (body) {
    return [{
      key: 'answer',
      label: isStreaming ? '生成中' : '回答',
      content: body,
      isGenerating: isStreaming,
    }]
  }

  const questionText = question.trim()
  if (questionText) {
    return [{
      key: 'question',
      label: '问题',
      content: questionText,
      isGenerating: isStreaming,
    }]
  }

  return [{
    key: 'waiting',
    label: isStreaming ? '生成中' : '等待',
    content: isStreaming ? '正在生成答案结构…' : '等待新的回答…',
    isGenerating: isStreaming,
  }]
}

function parseMarkdownFocusSections(answerText: string): Array<{ label: string; content: string }> {
  const sections: Array<{ label: string; content: string }> = []
  let current: { label: string; content: string } | null = null
  let codeFenceMarker = ''
  let preamble = ''

  for (const rawLine of answerText.split('\n')) {
    const line = rawLine.trimEnd()
    const fence = parseMarkdownFenceLine(line)
    if (fence) {
      if (!codeFenceMarker) {
        codeFenceMarker = fence.marker
      } else if (isClosingMarkdownFence(fence.marker, codeFenceMarker)) {
        codeFenceMarker = ''
      }
      if (current) {
        current.content = appendFocusLine(current.content, rawLine)
      } else {
        preamble = appendFocusLine(preamble, rawLine)
      }
      continue
    }

    const label = codeFenceMarker ? null : getFocusHeadingLabel(line)
    if (label) {
      current = { label, content: '' }
      sections.push(current)
      continue
    }

    if (current) {
      current.content = appendFocusLine(current.content, rawLine)
    } else {
      preamble = appendFocusLine(preamble, rawLine)
    }
  }

  const cleanPreamble = preamble.trim()
  const withPreamble = cleanPreamble ? [{ label: getOpeningTabLabel(cleanPreamble), content: cleanPreamble }, ...sections] : sections

  return withPreamble
    .map((tab) => ({ ...tab, content: tab.content.trim() }))
    .filter((tab) => tab.label)
}

function getOpeningTabLabel(text: string) {
  if (/```|class\s+\w+|def\s+\w+|function\s+\w+|SELECT\s+/i.test(text)) return '代码'
  if (/[。！？.!?]\s*$/.test(text) && text.length <= 90) return '结论'
  return '概览'
}

function getFocusHeadingLabel(line: string) {
  const markdown = line.match(/^\s{0,3}#{2,4}\s+(.+?)\s*#*\s*$/)
  const bracket = line.match(/^\s*【([^】]{1,28})】\s*$/)
  const bold = line.match(/^\s*(?:[-*+]\s+)?(?:[\d一二三四五六七八九十]+[.)、\s-]+)?(?:\*\*|__)([^*_]{1,32}?)(?:\*\*|__)\s*[：:]?\s*$/)
  const raw = markdown?.[1] ?? bracket?.[1] ?? bold?.[1]
  if (!raw) return null
  const label = raw
    .replace(/^[\d一二三四五六七八九十]+[.)、\s-]+/, '')
    .replace(/^(\*\*|__)(.+)\1$/, '$2')
    .replace(/[`*_]/g, '')
    .replace(/[：:]\s*$/, '')
    .trim()
  if (!label || label.length > 24) return null
  return label
}

function appendFocusLine(content: string, line: string) {
  return `${content}${content ? '\n' : ''}${line}`
}

function OverlayMarkdown({ content }: { content: string }) {
  return (
    <div className="ov-markdown markdown-body">
      <ReactMarkdown components={OVERLAY_MARKDOWN_COMPONENTS}>{content}</ReactMarkdown>
    </div>
  )
}

function FocusSection({
  title,
  section,
  muted = false,
  emptyHint = '等待内容…',
}: {
  title: string
  section: { text: string; omitted: boolean }
  muted?: boolean
  emptyHint?: string
}) {
  const body = section.text.trim()
  return (
    <section className="ov-focus-section">
      <h2>{title}</h2>
      <div className={muted ? 'ov-focus-muted' : ''}>
        {section.omitted && <div className="ov-focus-omitted">…以上内容已省略</div>}
        {body ? <OverlayMarkdown content={body} /> : emptyHint}
      </div>
    </section>
  )
}
