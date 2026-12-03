import { useState, useEffect, useCallback, useRef } from 'react'

const MINIMUM_SELECTION_SIZE = 10
const modifierKey = window.api.platform === 'darwin' ? '⌘' : 'Ctrl'

function RegionCaptureOverlay(): React.JSX.Element {
  const captureMode = new URLSearchParams(window.location.search).get('mode')
  type Region = { x: number; y: number; width: number; height: number }
  type Point = { x: number; y: number }
  type Interaction = {
    kind: 'draw' | 'move' | 'resize'
    handle?: string
    pointerX: number
    pointerY: number
    start: Point
    initial: Region | null
  }

  const [selection, setSelection] = useState<Region | null>(null)
  const [interaction, setInteraction] = useState<Interaction | null>(null)
  const [captureError, setCaptureError] = useState('')
  const [captureSubmitting, setCaptureSubmitting] = useState(false)
  const selectionElementRef = useRef<HTMLDivElement>(null)
  const selectionLabelRef = useRef<HTMLDivElement>(null)
  const shadeElementRefs = useRef<Array<HTMLDivElement | null>>([])
  const animationFrameRef = useRef<number | null>(null)
  const pendingRegionRef = useRef<Region | null>(null)

  const captureShortcutSelection = useCallback(
    async (region: Region): Promise<void> => {
      if (
        captureMode !== 'shortcut-image' ||
        captureSubmitting ||
        region.width < MINIMUM_SELECTION_SIZE ||
        region.height < MINIMUM_SELECTION_SIZE
      ) {
        return
      }

      setCaptureError('')
      setCaptureSubmitting(true)
      try {
        const success = await window.api.captureShortcutRegionImage(region)
        if (!success) {
          setCaptureError('Không thể chụp vùng đã chọn. Vui lòng thử lại.')
        }
      } catch (error) {
        console.error('Lỗi chụp vùng đã chọn:', error)
        setCaptureError('Không thể chụp vùng đã chọn. Vui lòng thử lại.')
      } finally {
        setCaptureSubmitting(false)
      }
    },
    [captureMode, captureSubmitting]
  )

  useEffect(() => {
    document.documentElement.style.background = 'transparent'
    document.body.style.margin = '0'
    document.body.style.width = '100vw'
    document.body.style.height = '100vh'
    document.body.style.overflow = 'hidden'
    document.body.style.background = 'transparent'

    const root = document.getElementById('root')
    if (root) {
      root.style.width = '100vw'
      root.style.height = '100vh'
      root.style.margin = '0'
      root.style.background = 'transparent'
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        void window.api.closeRegionCapture()
        return
      }

      if (
        captureMode === 'shortcut-image' &&
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === 'c'
      ) {
        event.preventDefault()
        void window.api.copyAndCloseShortcutCapture()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [captureMode])

  const getPointerPosition = (event: React.PointerEvent): Point => ({
    x: Math.max(0, Math.min(event.clientX, window.innerWidth)),
    y: Math.max(0, Math.min(event.clientY, window.innerHeight))
  })

  const updateSelectionDom = (region: Region): void => {
    const right = region.x + region.width
    const bottom = region.y + region.height
    const shadeBounds = [
      { left: 0, top: 0, width: window.innerWidth, height: region.y },
      { left: 0, top: region.y, width: region.x, height: region.height },
      { left: right, top: region.y, width: window.innerWidth - right, height: region.height },
      { left: 0, top: bottom, width: window.innerWidth, height: window.innerHeight - bottom }
    ]

    shadeBounds.forEach((bounds, index) => {
      const shade = shadeElementRefs.current[index]
      if (!shade) return
      shade.style.left = `${bounds.left}px`
      shade.style.top = `${bounds.top}px`
      shade.style.width = `${Math.max(0, bounds.width)}px`
      shade.style.height = `${Math.max(0, bounds.height)}px`
    })

    const element = selectionElementRef.current
    if (element) {
      element.style.left = `${region.x}px`
      element.style.top = `${region.y}px`
      element.style.width = `${region.width}px`
      element.style.height = `${region.height}px`
    }

    if (captureMode === 'shortcut-image' && selectionLabelRef.current) {
      selectionLabelRef.current.textContent =
        region.width >= MINIMUM_SELECTION_SIZE && region.height >= MINIMUM_SELECTION_SIZE
          ? `Đã chụp ${Math.round(region.width)} × ${Math.round(region.height)} px · Kéo trong vùng để di chuyển, kéo cạnh/góc để đổi kích thước · ${modifierKey} + C để copy · Esc để thoát`
          : `Kéo để chọn vùng chụp ảnh · ${modifierKey} + C để copy · Esc để thoát`
    }
  }

  const cancelPendingFrame = (): void => {
    if (animationFrameRef.current !== null) {
      window.cancelAnimationFrame(animationFrameRef.current)
      animationFrameRef.current = null
    }
  }

  useEffect(
    () => () => {
      cancelPendingFrame()
    },
    []
  )

  const getRegionAtPointer = (drag: Interaction, pointer: Point): Region | null => {
    if (drag.kind === 'draw') {
      return {
        x: Math.min(drag.start.x, pointer.x),
        y: Math.min(drag.start.y, pointer.y),
        width: Math.abs(pointer.x - drag.start.x),
        height: Math.abs(pointer.y - drag.start.y)
      }
    }

    if (!drag.initial) return null
    const deltaX = pointer.x - drag.pointerX
    const deltaY = pointer.y - drag.pointerY

    if (drag.kind === 'move') {
      return {
        ...drag.initial,
        x: Math.max(0, Math.min(window.innerWidth - drag.initial.width, drag.initial.x + deltaX)),
        y: Math.max(0, Math.min(window.innerHeight - drag.initial.height, drag.initial.y + deltaY))
      }
    }

    let left = drag.initial.x
    let top = drag.initial.y
    let right = drag.initial.x + drag.initial.width
    let bottom = drag.initial.y + drag.initial.height
    const handle = drag.handle ?? ''

    if (handle.includes('w')) {
      left = Math.max(0, Math.min(right - MINIMUM_SELECTION_SIZE, left + deltaX))
    }
    if (handle.includes('e')) {
      right = Math.min(window.innerWidth, Math.max(left + MINIMUM_SELECTION_SIZE, right + deltaX))
    }
    if (handle.includes('n')) {
      top = Math.max(0, Math.min(bottom - MINIMUM_SELECTION_SIZE, top + deltaY))
    }
    if (handle.includes('s')) {
      bottom = Math.min(window.innerHeight, Math.max(top + MINIMUM_SELECTION_SIZE, bottom + deltaY))
    }

    return { x: left, y: top, width: right - left, height: bottom - top }
  }

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (captureSubmitting || event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const pointer = getPointerPosition(event)
    setInteraction({
      kind: 'draw',
      pointerX: pointer.x,
      pointerY: pointer.y,
      start: pointer,
      initial: selection
    })
    setSelection({ x: pointer.x, y: pointer.y, width: 0, height: 0 })
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (!interaction) return

    pendingRegionRef.current = getRegionAtPointer(interaction, getPointerPosition(event))
    if (animationFrameRef.current !== null) return

    animationFrameRef.current = window.requestAnimationFrame(() => {
      animationFrameRef.current = null
      if (pendingRegionRef.current) updateSelectionDom(pendingRegionRef.current)
    })
  }

  const handlePointerUp = async (event: React.PointerEvent<HTMLDivElement>): Promise<void> => {
    if (!interaction) return
    const finalSelection = getRegionAtPointer(interaction, getPointerPosition(event))
    cancelPendingFrame()
    pendingRegionRef.current = null
    setInteraction(null)
    const minSize = captureMode === 'shortcut-image' ? MINIMUM_SELECTION_SIZE : 2

    if (!finalSelection || finalSelection.width < minSize || finalSelection.height < minSize) {
      if (interaction.initial) updateSelectionDom(interaction.initial)
      setSelection(interaction.initial)
      return
    }

    updateSelectionDom(finalSelection)
    setSelection(finalSelection)
    if (captureMode === 'shortcut-image') {
      await captureShortcutSelection(finalSelection)
    } else if (interaction.kind === 'draw') {
      if (captureMode === 'image') {
        await window.api.captureRegionImage(finalSelection)
      } else {
        await window.api.captureRegion(finalSelection)
      }
    }
  }

  const handleSelectionPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (!selection || captureSubmitting || event.button !== 0) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    const pointer = getPointerPosition(event)
    setInteraction({
      kind: 'move',
      pointerX: pointer.x,
      pointerY: pointer.y,
      start: pointer,
      initial: selection
    })
  }

  const handleResizePointerDown = (
    event: React.PointerEvent<HTMLButtonElement>,
    handle: string
  ): void => {
    if (!selection || captureSubmitting || event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    const pointer = { x: event.clientX, y: event.clientY }
    setInteraction({
      kind: 'resize',
      handle,
      pointerX: pointer.x,
      pointerY: pointer.y,
      start: pointer,
      initial: selection
    })
  }

  const resizeHandles = [
    { id: 'nw', left: 0, top: 0, cursor: 'nwse-resize' },
    { id: 'n', left: '50%', top: 0, cursor: 'ns-resize' },
    { id: 'ne', left: '100%', top: 0, cursor: 'nesw-resize' },
    { id: 'e', left: '100%', top: '50%', cursor: 'ew-resize' },
    { id: 'se', left: '100%', top: '100%', cursor: 'nwse-resize' },
    { id: 's', left: '50%', top: '100%', cursor: 'ns-resize' },
    { id: 'sw', left: 0, top: '100%', cursor: 'nesw-resize' },
    { id: 'w', left: 0, top: '50%', cursor: 'ew-resize' }
  ]

  const selectionReady =
    selection !== null &&
    selection.width >= MINIMUM_SELECTION_SIZE &&
    selection.height >= MINIMUM_SELECTION_SIZE &&
    interaction?.kind !== 'draw'

  return (
    <div
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        if (!interaction) return
        cancelPendingFrame()
        pendingRegionRef.current = null
        if (interaction.initial) updateSelectionDom(interaction.initial)
        setSelection(interaction.initial)
        setInteraction(null)
      }}
      style={{
        position: 'fixed',
        inset: 0,
        cursor: interaction?.kind === 'move' ? 'grabbing' : 'crosshair',
        background: 'transparent',
        userSelect: 'none'
      }}
    >
      <div
        ref={selectionLabelRef}
        style={{
          position: 'absolute',
          top: 20,
          left: '50%',
          transform: 'translateX(-50%)',
          padding: '8px 12px',
          borderRadius: 6,
          color: '#fff',
          background: 'rgba(0, 0, 0, 0.72)',
          fontSize: 13,
          pointerEvents: 'none'
        }}
      >
        {captureMode === 'shortcut-image'
          ? selectionReady && selection
            ? `Đã chụp ${Math.round(selection.width)} × ${Math.round(selection.height)} px · Kéo trong vùng để di chuyển, kéo cạnh/góc để đổi kích thước · ${modifierKey} + C để copy · Esc để thoát`
            : `Kéo để chọn vùng chụp ảnh · ${modifierKey} + C để copy · Esc để thoát`
          : captureMode === 'image'
            ? 'Kéo để chọn vùng chụp ảnh · Esc để thoát'
            : 'Kéo để chọn vùng nhận dạng chữ · Esc để thoát'}
      </div>
      {captureError && (
        <div
          role="alert"
          style={{
            position: 'absolute',
            top: 64,
            left: '50%',
            transform: 'translateX(-50%)',
            padding: '6px 10px',
            borderRadius: 6,
            color: '#fff',
            background: 'rgba(170, 35, 35, 0.9)',
            fontSize: 12
          }}
        >
          {captureError}
        </div>
      )}
      {selection && (
        <>
          {[0, 1, 2, 3].map((index) => (
            <div
              key={`shade-${index}`}
              ref={(element) => {
                shadeElementRefs.current[index] = element
              }}
              style={{
                position: 'absolute',
                background: 'rgba(0, 0, 0, 0.38)',
                pointerEvents: 'none'
              }}
            />
          ))}
          <div
            ref={selectionElementRef}
            onPointerDown={selectionReady ? handleSelectionPointerDown : undefined}
            style={{
              position: 'absolute',
              left: selection.x,
              top: selection.y,
              width: selection.width,
              height: selection.height,
              border: `1px solid ${selectionReady ? '#3478f6' : 'rgba(255, 255, 255, 0.95)'}`,
              background: 'transparent',
              boxSizing: 'border-box',
              pointerEvents: selectionReady ? 'auto' : 'none',
              cursor: interaction?.kind === 'move' ? 'grabbing' : 'grab'
            }}
          >
            {selectionReady &&
              resizeHandles.map((handle) => (
                <button
                  key={handle.id}
                  type="button"
                  aria-label={`Resize selection ${handle.id}`}
                  onPointerDown={(event) => handleResizePointerDown(event, handle.id)}
                  style={{
                    position: 'absolute',
                    left: handle.left,
                    top: handle.top,
                    width: 12,
                    height: 12,
                    padding: 0,
                    border: '2px solid #3478f6',
                    borderRadius: '50%',
                    background: '#fff',
                    transform: 'translate(-50%, -50%)',
                    cursor: handle.cursor,
                    pointerEvents: 'auto'
                  }}
                />
              ))}
          </div>
        </>
      )}
    </div>
  )
}

function OcrResultWindow(): React.JSX.Element {
  const [result, setResult] = useState<{
    image: string
    text: string
    loading: boolean
    error: string | null
  } | null>(null)
  const [loadError, setLoadError] = useState('')
  const [copyStatus, setCopyStatus] = useState('')

  useEffect(() => {
    document.documentElement.style.height = '100%'
    document.body.style.display = 'block'
    document.body.style.width = '100%'
    document.body.style.height = '100%'
    document.body.style.minHeight = '0'
    document.body.style.margin = '0'
    document.body.style.overflow = 'hidden'
    document.body.style.background = '#1c1c1e'

    const root = document.getElementById('root')
    if (root) {
      root.style.display = 'flex'
      root.style.width = '100%'
      root.style.height = '100%'
      root.style.margin = '0'
      root.style.alignItems = 'stretch'
      root.style.justifyContent = 'stretch'
      root.style.flexDirection = 'column'
    }

    const unsubscribe = window.api.onOcrResultUpdated(setResult)
    void window.api
      .getOcrResult()
      .then(setResult)
      .catch((error: unknown) => {
        console.error('Lỗi tải kết quả OCR:', error)
        setLoadError('Không thể tải kết quả nhận dạng.')
      })

    return () => {
      unsubscribe()
    }
  }, [])

  const copyText = useCallback(async (): Promise<void> => {
    if (!result?.text || result.loading) return
    try {
      await window.api.copyText(result.text)
      await window.api.closeOcrResult()
    } catch (error) {
      console.error('Lỗi sao chép văn bản:', error)
      setCopyStatus('Không thể sao chép')
    }
  }, [result])

  const close = (): void => {
    void window.api.closeOcrResult()
  }

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'c') {
        event.preventDefault()
        void copyText()
      } else if (event.key === 'Escape') {
        event.preventDefault()
        void window.api.closeOcrResult()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [copyText, result])

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        color: '#f5f5f7',
        background: '#1c1c1e'
      }}
    >
      <header
        style={
          {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            height: 44,
            minHeight: 44,
            padding: '0 14px',
            borderBottom: '1px solid #38383a',
            WebkitAppRegion: 'drag'
          } as React.CSSProperties
        }
      >
        <strong style={{ fontSize: 13, fontWeight: 600 }}>Văn bản nhận dạng</strong>
        <button
          onClick={close}
          aria-label="Đóng"
          style={
            {
              border: 0,
              padding: '2px 6px',
              color: '#aaa',
              background: 'transparent',
              fontSize: 20,
              cursor: 'pointer',
              WebkitAppRegion: 'no-drag'
            } as React.CSSProperties
          }
        >
          ×
        </button>
      </header>

      <main style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        <section
          aria-label="Ảnh đã chụp"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '50%',
            minWidth: 0,
            padding: 12,
            borderRight: '1px solid #38383a',
            background: '#141416'
          }}
        >
          {result?.image && (
            <img
              src={result.image}
              alt="Ảnh vùng đã chụp"
              style={{
                display: 'block',
                maxWidth: '100%',
                maxHeight: '100%',
                objectFit: 'contain'
              }}
            />
          )}
        </section>
        <section
          aria-label="Văn bản từ ảnh"
          style={{
            display: 'flex',
            flexDirection: 'column',
            width: '50%',
            minWidth: 0,
            minHeight: 0,
            overflow: 'hidden'
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '14px 14px 10px'
            }}
          >
            <span
              style={{
                color: '#9b9ba1',
                fontSize: 11,
                fontWeight: 600,
                letterSpacing: 0.6,
                textTransform: 'uppercase'
              }}
            >
              OCR tiếng Việt · Latin/English
            </span>
          </div>
          <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '0 14px 14px' }}>
            {copyStatus && (
              <div style={{ marginBottom: 8, color: '#ff8b8b', fontSize: 11 }}>{copyStatus}</div>
            )}
            {result?.loading ? (
              <p style={{ color: '#aaa', fontSize: 13 }}>Đang nhận dạng văn bản…</p>
            ) : result?.error || loadError ? (
              <p style={{ color: '#ff8b8b', fontSize: 13 }}>{result?.error || loadError}</p>
            ) : result?.text ? (
              <pre
                style={{
                  margin: 0,
                  color: '#f5f5f7',
                  font: '13px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
                  whiteSpace: 'pre-wrap',
                  overflowWrap: 'anywhere'
                }}
              >
                {result.text}
              </pre>
            ) : result ? (
              <p style={{ color: '#aaa', fontSize: 13 }}>Không tìm thấy văn bản trong vùng chụp.</p>
            ) : null}
          </div>
          <footer
            style={{
              display: 'flex',
              justifyContent: 'flex-end',
              padding: '10px 14px',
              borderTop: '1px solid #38383a'
            }}
          >
            <button
              onClick={() => void copyText()}
              disabled={!result?.text || result.loading}
              title="Copy văn bản"
              style={{
                border: '1px solid #48484b',
                borderRadius: 6,
                padding: '5px 8px',
                color: result?.text && !result.loading ? '#fff' : '#777',
                background: '#2c2c2e',
                fontSize: 12,
                cursor: result?.text && !result.loading ? 'pointer' : 'default'
              }}
            >
              Copy ({modifierKey} + C)
            </button>
          </footer>
        </section>
      </main>
    </div>
  )
}

function PopoverApp(): React.JSX.Element {
  const [image, setImage] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [showSettings, setShowSettings] = useState(false)
  const [autoLaunchEnabled, setAutoLaunchEnabled] = useState(false)
  const [isDevMode, setIsDevMode] = useState(false)
  const [settingsLoaded, setSettingsLoaded] = useState(false)
  const [autoLaunchUpdating, setAutoLaunchUpdating] = useState(false)
  const [settingsError, setSettingsError] = useState('')
  const settingsLoading = showSettings && !settingsLoaded

  const handleCapture = async (): Promise<void> => {
    try {
      setLoading(true)
      setMessage('')

      const screens = await window.api.captureScreen()

      if (screens.length > 0) {
        setImage(screens[0].image)
        setMessage('Chụp màn hình thành công!')
      }
    } catch (error) {
      console.error('Lỗi chụp màn hình:', error)
      setMessage('Chụp màn hình thất bại!')
    } finally {
      setLoading(false)
    }
  }

  const handleRegionCapture = async (): Promise<void> => {
    await window.api.startRegionCapture()
  }

  const handleRegionImageCapture = async (): Promise<void> => {
    await window.api.closePopover()
    await window.api.startRegionImageCapture()
  }

  const handleCaptureScreenOcr = async (): Promise<void> => {
    await window.api.closePopover()
    await window.api.captureScreenOcr()
  }

  const handleCopy = useCallback(async (): Promise<void> => {
    if (!image) {
      setMessage('Vui lòng chụp màn hình trước!')
      return
    }

    try {
      await window.api.copyImage(image)
      setMessage(`Đã copy ảnh! Nhấn ${modifierKey} + V để dán.`)
    } catch (error) {
      console.error('Lỗi copy ảnh:', error)
      setMessage('Copy ảnh thất bại!')
    }
  }, [image])

  const handleClose = async (): Promise<void> => {
    await window.api.closePopover()
  }

  const openSettings = (): void => {
    setSettingsError('')
    setSettingsLoaded(false)
    setShowSettings(true)
  }

  const handleAutoLaunchChange = async (enabled: boolean): Promise<void> => {
    try {
      setAutoLaunchUpdating(true)
      setSettingsError('')
      const updated = await window.api.setAutoLaunch(enabled)
      if (!updated) throw new Error('Không thể cập nhật cài đặt khởi động cùng máy.')
      setAutoLaunchEnabled(enabled)
    } catch (error) {
      console.error('Lỗi cập nhật khởi động cùng máy:', error)
      setSettingsError('Không thể cập nhật cài đặt khởi động cùng máy.')
    } finally {
      setAutoLaunchUpdating(false)
    }
  }

  useEffect(() => {
    if (!showSettings) return

    let active = true

    Promise.all([window.api.getAutoLaunch(), window.api.isDevMode()])
      .then(([enabled, devMode]) => {
        if (!active) return
        setAutoLaunchEnabled(enabled)
        setIsDevMode(devMode)
      })
      .catch((error: unknown) => {
        console.error('Lỗi tải cài đặt:', error)
        if (active) setSettingsError('Không thể tải cài đặt.')
      })
      .finally(() => {
        if (active) setSettingsLoaded(true)
      })

    return () => {
      active = false
    }
  }, [showSettings])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (
        !showSettings &&
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'c'
      ) {
        event.preventDefault()
        void handleCopy()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [handleCopy, showSettings])

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        padding: 20,
        color: '#fff',
        background: '#1c1c1e',
        minHeight: '100vh',
        boxSizing: 'border-box'
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center'
        }}
      >
        <h2 style={{ margin: 0 }}>{showSettings ? 'Cài đặt' : 'Screenshot App'}</h2>
        <button
          onClick={handleClose}
          title="Đóng"
          style={{
            border: 'none',
            background: 'transparent',
            color: '#aaa',
            fontSize: 22,
            cursor: 'pointer'
          }}
        >
          ×
        </button>
      </div>

      {showSettings ? (
        <div style={{ marginTop: 20 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
            <input
              type="checkbox"
              checked={autoLaunchEnabled}
              disabled={
                settingsLoading || autoLaunchUpdating || isDevMode || Boolean(settingsError)
              }
              onChange={(event) => void handleAutoLaunchChange(event.currentTarget.checked)}
            />
            <span>Khởi động cùng máy tính</span>
          </label>
          {isDevMode && (
            <small style={{ display: 'block', margin: '6px 0 0 24px', color: '#999' }}>
              (Chỉ khả dụng ở bản chính thức)
            </small>
          )}
          {settingsLoading && <p style={{ color: '#aaa', fontSize: 12 }}>Đang tải cài đặt...</p>}
          {settingsError && (
            <p role="alert" style={{ color: '#ff8b8b', fontSize: 12 }}>
              {settingsError}
            </p>
          )}
          <button onClick={() => setShowSettings(false)} style={{ marginTop: 20 }}>
            Quay lại
          </button>
        </div>
      ) : (
        <>
          <p>Ứng dụng chụp màn hình</p>
          <p>
            <strong>{modifierKey} + Shift + Z:</strong> Chọn vùng và copy ảnh vào Clipboard
          </p>
          <p>
            <strong>{modifierKey} + Shift + G:</strong> Chọn vùng và nhận dạng chữ
          </p>
          <p>
            <strong>{modifierKey} + C:</strong> Copy ảnh vào Clipboard
          </p>

          <button onClick={handleRegionCapture}>Chọn vùng &amp; OCR</button>
          <button onClick={handleRegionImageCapture} style={{ marginLeft: 8 }}>
            Chọn vùng chụp ảnh
          </button>
          <button onClick={handleCaptureScreenOcr} style={{ marginLeft: 8 }}>
            OCR toàn màn hình
          </button>
          <button onClick={handleCapture} disabled={loading} style={{ marginLeft: 8 }}>
            {loading ? 'Đang chụp...' : 'Chụp toàn màn hình'}
          </button>

          {image && (
            <div style={{ marginTop: 20 }}>
              <h3>Ảnh vừa chụp:</h3>
              <img
                src={image}
                alt="Screenshot"
                style={{
                  maxWidth: '100%',
                  maxHeight: 250,
                  objectFit: 'contain',
                  border: '1px solid #555'
                }}
              />
              <p>Nhấn {modifierKey} + C để copy ảnh</p>
              <button onClick={handleCopy}>Copy ảnh</button>
            </div>
          )}

          {message && <p>{message}</p>}
        </>
      )}
      {!showSettings && (
        <div style={{ marginTop: 'auto', paddingTop: 20 }}>
          <button onClick={openSettings}>⚙️ Cài đặt</button>
        </div>
      )}
    </div>
  )
}

function SaveImageNotice(): React.JSX.Element {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    document.documentElement.style.height = '100%'
    document.body.style.width = '100%'
    document.body.style.height = '100%'
    document.body.style.margin = '0'
    document.body.style.overflow = 'hidden'
    document.body.style.background = '#1c1c1e'

    const root = document.getElementById('root')
    if (root) {
      root.style.width = '100%'
      root.style.height = '100%'
      root.style.margin = '0'
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        void window.api.closeRegionCapture()
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'c') {
        event.preventDefault()
        void window.api.copyAndCloseShortcutCapture()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  const saveImage = async (): Promise<void> => {
    try {
      setSaving(true)
      setError('')
      await window.api.saveCapturedImage()
    } catch (saveError) {
      console.error('Lỗi lưu ảnh:', saveError)
      setError('Không thể lưu ảnh. Vui lòng thử lại.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        width: '100%',
        height: '100%',
        boxSizing: 'border-box',
        padding: '0 16px',
        color: '#f5f5f7',
        background: '#1c1c1e',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
      }}
    >
      <div style={{ minWidth: 0 }}>
        <strong style={{ fontSize: 14, fontWeight: 600 }}>Image copied to clipboard</strong>
        <div style={{ color: '#aaa', fontSize: 11 }}>{modifierKey} + C to copy and close</div>
        {error && (
          <div role="alert" style={{ color: '#ff8b8b', fontSize: 11 }}>
            {error}
          </div>
        )}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <button
          onClick={() => void saveImage()}
          disabled={saving}
          style={{
            border: 0,
            borderRadius: 6,
            padding: '8px 14px',
            color: '#fff',
            background: '#3478f6',
            fontSize: 13,
            fontWeight: 600,
            cursor: saving ? 'default' : 'pointer'
          }}
        >
          {saving ? 'Saving…' : 'Save Image'}
        </button>
      </div>
    </div>
  )
}

function App(): React.JSX.Element {
  const captureMode = new URLSearchParams(window.location.search).get('capture')
  if (captureMode === 'region') return <RegionCaptureOverlay />
  if (captureMode === 'ocr-result') return <OcrResultWindow />
  if (captureMode === 'save-image') return <SaveImageNotice />
  return <PopoverApp />
}

export default App
