import {
  app,
  shell,
  BrowserWindow,
  ipcMain,
  dialog,
  desktopCapturer,
  clipboard,
  nativeImage,
  Tray,
  screen,
  globalShortcut
} from 'electron'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { createWorker, OEM } from 'tesseract.js'
import vietnameseLanguageData from '@tesseract.js-data/vie'
import icon from '../../resources/icon.png?asset'

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let selectionWindow: BrowserWindow | null = null
let ocrWindow: BrowserWindow | null = null
let saveImageWindow: BrowserWindow | null = null
let saveImageReady = false
let saveImageNoticePending = false
let capturedImage: Electron.NativeImage | null = null
let frozenScreen: Electron.NativeImage | null = null
let selectionDisplay: Electron.Display | null = null
let regionCaptureGeneration = 0
let ocrWorkerPromise: Promise<Awaited<ReturnType<typeof createWorker>>> | null = null
let ocrRequestId = 0

type OcrResult = {
  image: string
  text: string
  loading: boolean
  error: string | null
}

let ocrResult: OcrResult | null = null

const WINDOW_WIDTH = 420
const WINDOW_HEIGHT = 500
const OCR_WINDOW_WIDTH = 600
const OCR_WINDOW_HEIGHT = 400
const SAVE_IMAGE_WINDOW_WIDTH = 600
const SAVE_IMAGE_WINDOW_HEIGHT = 60

// Chụp màn hình và tự động lưu ảnh vào Clipboard
async function captureScreen(): Promise<boolean> {
  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: {
        width: 1920,
        height: 1080
      }
    })

    if (sources.length === 0) return false

    capturedImage = sources[0].thumbnail

    // Tự động copy ảnh vào Clipboard
    clipboard.writeImage(capturedImage)

    console.log('Đã chụp màn hình và lưu vào Clipboard')

    return true
  } catch (error) {
    console.error('Lỗi chụp màn hình:', error)
    return false
  }
}

// Copy ảnh đã chụp vào Clipboard
function copyCapturedImage(): boolean {
  if (!capturedImage || capturedImage.isEmpty()) {
    return false
  }

  clipboard.writeImage(capturedImage)
  return true
}

async function grabDisplayImage(display: Electron.Display): Promise<Electron.NativeImage | null> {
  const scale = display.scaleFactor || 1
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: {
      width: Math.round(display.bounds.width * scale),
      height: Math.round(display.bounds.height * scale)
    }
  })

  const displayId = display.id.toString()
  const source =
    sources.find((item) => item.display_id === displayId) ||
    sources.find((item) => item.display_id !== '') ||
    sources[0]

  return source?.thumbnail ?? null
}

function captureRegion(
  region: {
    x: number
    y: number
    width: number
    height: number
  },
  keepSelectionVisible = false
): boolean {
  if (!selectionDisplay || !frozenScreen || region.width < 2 || region.height < 2) return false

  try {
    const display = selectionDisplay
    const overlayBounds = selectionWindow?.getContentBounds()

    if (!overlayBounds) return false

    const thumbnail = frozenScreen
    const thumbnailSize = thumbnail.getSize()
    const cropScaleX = thumbnailSize.width / overlayBounds.width
    const cropScaleY = thumbnailSize.height / overlayBounds.height
    const offsetX =
      ((overlayBounds.x - display.bounds.x) * thumbnailSize.width) / display.bounds.width
    const offsetY =
      ((overlayBounds.y - display.bounds.y) * thumbnailSize.height) / display.bounds.height
    const left = Math.max(0, Math.floor(offsetX + region.x * cropScaleX))
    const top = Math.max(0, Math.floor(offsetY + region.y * cropScaleY))
    const right = Math.min(
      thumbnailSize.width,
      Math.ceil(offsetX + (region.x + region.width) * cropScaleX)
    )
    const bottom = Math.min(
      thumbnailSize.height,
      Math.ceil(offsetY + (region.y + region.height) * cropScaleY)
    )

    if (right <= left || bottom <= top) return false

    console.log('Crop vùng màn hình:', {
      region,
      displayBounds: display.bounds,
      overlayBounds,
      thumbnailSize,
      crop: { x: left, y: top, width: right - left, height: bottom - top }
    })

    capturedImage = thumbnail.crop({
      x: left,
      y: top,
      width: right - left,
      height: bottom - top
    })

    if (capturedImage.isEmpty()) return false

    clipboard.writeImage(capturedImage)
    console.log('Đã chụp vùng và lưu vào Clipboard')
    return true
  } catch (error) {
    console.error('Lỗi chụp vùng:', error)
    return false
  } finally {
    if (!keepSelectionVisible) closeSelectionWindow()
  }
}

function publishOcrResult(): void {
  if (ocrWindow && !ocrWindow.isDestroyed() && ocrResult) {
    ocrWindow.webContents.send('ocr-result-updated', ocrResult)
  }
}

function prepareSaveImageWindow(): void {
  if (saveImageWindow && !saveImageWindow.isDestroyed()) return

  saveImageReady = false
  saveImageNoticePending = false
  const noticeWindow = new BrowserWindow({
    width: SAVE_IMAGE_WINDOW_WIDTH,
    height: SAVE_IMAGE_WINDOW_HEIGHT,
    show: false,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: true,
    autoHideMenuBar: true,
    backgroundColor: '#1c1c1e',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  saveImageWindow = noticeWindow
  noticeWindow.setAlwaysOnTop(true, process.platform === 'darwin' ? 'screen-saver' : 'floating')
  noticeWindow.on('closed', () => {
    if (saveImageWindow === noticeWindow) {
      saveImageWindow = null
      saveImageReady = false
      saveImageNoticePending = false
    }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    noticeWindow.loadURL(`${process.env['ELECTRON_RENDERER_URL']}?capture=save-image`)
  } else {
    noticeWindow.loadFile(join(__dirname, '../renderer/index.html'), {
      query: { capture: 'save-image' }
    })
  }

  noticeWindow.once('ready-to-show', () => {
    if (saveImageWindow === noticeWindow && !noticeWindow.isDestroyed()) {
      saveImageReady = true
      if (saveImageNoticePending) {
        saveImageNoticePending = false
        noticeWindow.showInactive()
      }
    }
  })
}

function showSaveImageNotice(region: {
  x: number
  y: number
  width: number
  height: number
}): boolean {
  if (saveImageWindow && !saveImageWindow.isDestroyed() && saveImageWindow.isVisible()) return false
  if (!saveImageWindow || saveImageWindow.isDestroyed()) prepareSaveImageWindow()
  if (!saveImageWindow || saveImageWindow.isDestroyed()) return false

  const overlayBounds = selectionWindow?.getContentBounds()
  const workArea = selectionDisplay?.workArea ?? screen.getPrimaryDisplay().workArea
  const selectionCenterX = (overlayBounds?.x ?? workArea.x) + region.x + region.width / 2
  const selectionTopY = (overlayBounds?.y ?? workArea.y) + region.y
  const selectionBottomY = (overlayBounds?.y ?? workArea.y) + region.y + region.height
  const workAreaBottom = workArea.y + workArea.height
  const preferredY =
    selectionBottomY + 10 + SAVE_IMAGE_WINDOW_HEIGHT <= workAreaBottom
      ? selectionBottomY + 10
      : selectionTopY - SAVE_IMAGE_WINDOW_HEIGHT - 10
  const x = Math.max(
    workArea.x,
    Math.min(
      Math.round(selectionCenterX - SAVE_IMAGE_WINDOW_WIDTH / 2),
      workArea.x + workArea.width - SAVE_IMAGE_WINDOW_WIDTH
    )
  )
  const y = Math.max(workArea.y, Math.min(preferredY, workAreaBottom - SAVE_IMAGE_WINDOW_HEIGHT))
  saveImageWindow.setPosition(x, Math.round(y))
  if (saveImageReady) {
    saveImageWindow.showInactive()
  } else {
    saveImageNoticePending = true
  }
  return true
}

function preprocessForOcr(image: Electron.NativeImage): Electron.NativeImage {
  try {
    const { width, height } = image.getSize()
    const total = width * height
    if (total === 0) return image

    const bitmap = Buffer.from(image.toBitmap())
    const gray = new Uint8Array(total)
    const histogram = new Uint32Array(256)
    let sum = 0

    // toBitmap trả về BGRA
    for (let i = 0, p = 0; i < bitmap.length; i += 4, p++) {
      const value = Math.round(0.114 * bitmap[i] + 0.587 * bitmap[i + 1] + 0.299 * bitmap[i + 2])
      gray[p] = value
      histogram[value]++
      sum += value
    }

    let low = 0
    let accumulated = 0
    while (low < 255 && accumulated + histogram[low] < total * 0.01) {
      accumulated += histogram[low]
      low++
    }

    let high = 255
    accumulated = 0
    while (high > 0 && accumulated + histogram[high] < total * 0.01) {
      accumulated += histogram[high]
      high--
    }

    if (high - low < 20) return image

    const range = high - low
    const isDark = sum / total < 128

    for (let i = 0, p = 0; i < bitmap.length; i += 4, p++) {
      let value = Math.round(((gray[p] - low) * 255) / range)
      value = Math.max(0, Math.min(255, value))
      if (isDark) value = 255 - value
      bitmap[i] = value
      bitmap[i + 1] = value
      bitmap[i + 2] = value
      bitmap[i + 3] = 255
    }

    return nativeImage.createFromBitmap(bitmap, { width, height })
  } catch (error) {
    console.error('Lỗi tiền xử lý ảnh trước khi OCR:', error)
    return image
  }
}

async function recognizeImage(image: Electron.NativeImage, requestId: number): Promise<void> {
  try {
    if (!ocrWorkerPromise) {
      ocrWorkerPromise = (async () => {
        const languagePath = join(app.getPath('userData'), 'tessdata')
        await mkdir(languagePath, { recursive: true })
        await copyFile(
          join(vietnameseLanguageData.langPath, 'vie.traineddata.gz'),
          join(languagePath, 'vie.traineddata.gz')
        )

        return createWorker('vie', OEM.LSTM_ONLY, {
          langPath: languagePath,
          gzip: true,
          cacheMethod: 'none'
        })
      })()
    }

    let worker: Awaited<ReturnType<typeof createWorker>>
    try {
      worker = await ocrWorkerPromise
    } catch (error) {
      ocrWorkerPromise = null
      throw error
    }

    const startedAt = Date.now()
    const { width } = image.getSize()
    const scale = width < 1000 ? 3 : width < 2000 ? 2 : 1
    const resizedImage =
      scale > 1 ? image.resize({ width: width * scale, quality: 'best' }) : image
    const ocrImage = preprocessForOcr(resizedImage)

    const { data } = await worker.recognize(ocrImage.toPNG())
    const text = data.text.normalize('NFC').trim()
    console.log(`OCR xong: ${Date.now() - startedAt}ms, ${text.length} ký tự, phóng x${scale}`)

    if (requestId !== ocrRequestId || !ocrResult) return

    ocrResult = { ...ocrResult, text, loading: false }
  } catch (error) {
    console.error('Lỗi nhận dạng văn bản trong ảnh:', error)
    if (requestId !== ocrRequestId || !ocrResult) return

    ocrResult = {
      ...ocrResult,
      loading: false,
      error: 'Không thể nhận dạng văn bản trong ảnh.'
    }
  }

  publishOcrResult()
}

function showOcrResult(image: Electron.NativeImage): void {
  ocrRequestId += 1
  const requestId = ocrRequestId
  ocrResult = { image: image.toDataURL(), text: '', loading: true, error: null }

  if (ocrWindow && !ocrWindow.isDestroyed()) ocrWindow.close()

  const workArea = screen.getPrimaryDisplay().workArea
  ocrWindow = new BrowserWindow({
    x: Math.round(workArea.x + (workArea.width - OCR_WINDOW_WIDTH) / 2),
    y: Math.round(workArea.y + (workArea.height - OCR_WINDOW_HEIGHT) / 2),
    width: OCR_WINDOW_WIDTH,
    height: OCR_WINDOW_HEIGHT,
    show: false,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: true,
    autoHideMenuBar: true,
    backgroundColor: '#1c1c1e',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  ocrWindow.on('closed', () => {
    ocrWindow = null
    if (requestId === ocrRequestId) ocrResult = null
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    ocrWindow.loadURL(`${process.env['ELECTRON_RENDERER_URL']}?capture=ocr-result`)
  } else {
    ocrWindow.loadFile(join(__dirname, '../renderer/index.html'), {
      query: { capture: 'ocr-result' }
    })
  }

  ocrWindow.once('ready-to-show', () => {
    ocrWindow?.show()
    ocrWindow?.focus()
  })

  void recognizeImage(image, requestId)
}

function closeSelectionWindow(): void {
  const windowToClose = selectionWindow
  selectionWindow = null
  selectionDisplay = null
  frozenScreen = null
  windowToClose?.close()
}

async function createSelectionWindow(
  mode: 'ocr' | 'image' | 'shortcut-image' = 'ocr'
): Promise<void> {
  const token = ++regionCaptureGeneration
  if (selectionWindow) {
    closeSelectionWindow()
  }
  if (saveImageWindow && !saveImageWindow.isDestroyed()) {
    saveImageWindow.close()
    saveImageWindow = null
    saveImageReady = false
    saveImageNoticePending = false
  }
  if (mode === 'shortcut-image') prepareSaveImageWindow()

  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  await new Promise((resolve) => setTimeout(resolve, 80))

  let screenImage: Electron.NativeImage | null
  try {
    screenImage = await grabDisplayImage(display)
  } catch (error) {
    console.error('Lỗi chụp màn hình trước khi mở vùng chọn:', error)
    return
  }

  if (token !== regionCaptureGeneration || !screenImage || screenImage.isEmpty()) return

  frozenScreen = screenImage
  selectionDisplay = display
  const bounds = display.bounds

  selectionWindow = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: true,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  const createdWindow = selectionWindow
  createdWindow.on('closed', () => {
    if (selectionWindow === createdWindow) {
      selectionWindow = null
      selectionDisplay = null
      frozenScreen = null
    }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    selectionWindow.loadURL(`${process.env['ELECTRON_RENDERER_URL']}?capture=region&mode=${mode}`)
  } else {
    const pageUrl = join(__dirname, '../renderer/index.html')
    selectionWindow.loadFile(pageUrl, { query: { capture: 'region', mode } })
  }

  selectionWindow.once('ready-to-show', () => {
    selectionWindow?.show()
    selectionWindow?.focus()
  })
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT,
    show: false,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: true,
    autoHideMenuBar: true,
    backgroundColor: '#1c1c1e',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  mainWindow.on('blur', () => {
    mainWindow?.hide()
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// Hiển thị giao diện bên dưới icon
function showWindow(): void {
  if (!mainWindow || !tray) return

  const trayBounds = tray.getBounds()

  const display = screen.getDisplayNearestPoint({
    x: Math.round(trayBounds.x + trayBounds.width / 2),
    y: Math.round(trayBounds.y + trayBounds.height / 2)
  })

  const workArea = display.workArea

  const x = Math.max(
    workArea.x,
    Math.min(
      Math.round(trayBounds.x + trayBounds.width / 2 - WINDOW_WIDTH / 2),
      workArea.x + workArea.width - WINDOW_WIDTH
    )
  )

  const y = Math.max(
    workArea.y,
    Math.min(trayBounds.y + trayBounds.height, workArea.y + workArea.height - WINDOW_HEIGHT)
  )

  mainWindow.setPosition(x, y)
  mainWindow.show()
  mainWindow.focus()
}

// Ẩn hoặc hiện giao diện
function toggleWindow(): void {
  if (!mainWindow) return

  if (mainWindow.isVisible()) {
    mainWindow.hide()
  } else {
    showWindow()
  }
}

// Tạo icon trên khay hệ thống
function createTray(): void {
  const trayImage = nativeImage.createFromPath(icon).resize({ width: 18, height: 18 })

  // trayImage.setTemplateImage(true)

  tray = new Tray(trayImage)
  tray.setToolTip('Screenshot App')

  tray.on('click', toggleWindow)
}

app.whenReady().then(() => {
  if (is.dev && process.platform === 'darwin') {
    const dockIcon = nativeImage.createFromPath(icon)
    if (app.dock && !dockIcon.isEmpty()) {
      app.dock.setIcon(dockIcon)
    }
  }

  electronApp.setAppUserModelId('com.screenshot.app')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  ipcMain.handle('get-auto-launch', () => {
    if (!['darwin', 'win32'].includes(process.platform) || is.dev) return false
    return app.getLoginItemSettings().openAtLogin
  })

  ipcMain.handle('set-auto-launch', (_event, enabled: boolean) => {
    if (!['darwin', 'win32'].includes(process.platform) || is.dev || typeof enabled !== 'boolean') {
      return false
    }
    app.setLoginItemSettings({ openAtLogin: enabled })
    return true
  })

  ipcMain.handle('is-dev-mode', () => is.dev)

  // API chụp toàn màn hình cho giao diện
  ipcMain.handle('capture-screen', async () => {
    const success = await captureScreen()

    if (!success || !capturedImage) return []

    return [
      {
        name: 'Screen',
        image: capturedImage.toDataURL()
      }
    ]
  })

  ipcMain.handle('start-region-capture', () => {
    mainWindow?.hide()
    void createSelectionWindow()
    return true
  })

  ipcMain.handle('start-region-image-capture', () => {
    mainWindow?.hide()
    void createSelectionWindow('image')
    return true
  })

  ipcMain.handle('capture-region', (_event, region) => {
    const success = captureRegion(region)
    if (success && capturedImage) showOcrResult(capturedImage)
    return success
  })

  ipcMain.handle('capture-region-image', (_event, region) => captureRegion(region))

  ipcMain.handle('capture-shortcut-region-image', (_event, region) => {
    const noticeShown = showSaveImageNotice(region)
    const success = captureRegion(region, true)
    if (!success && noticeShown) {
      saveImageNoticePending = false
      saveImageWindow?.hide()
    }
    return success
  })

  ipcMain.handle('save-captured-image', async () => {
    if (!capturedImage || capturedImage.isEmpty()) {
      throw new Error('Không có ảnh đã chụp để lưu.')
    }

    const result = await dialog.showSaveDialog({
      title: 'Save Image',
      defaultPath: join(app.getPath('pictures'), 'Screenshot.png'),
      buttonLabel: 'Save',
      filters: [{ name: 'PNG Image', extensions: ['png'] }]
    })

    if (result.canceled || !result.filePath) return false

    await writeFile(result.filePath, capturedImage.toPNG())
    closeSelectionWindow()
    saveImageWindow?.close()
    return true
  })

  ipcMain.handle('copy-and-close-shortcut-capture', () => {
    if (!copyCapturedImage()) {
      return false
    }

    closeSelectionWindow()
    saveImageWindow?.close()
    return true
  })

  ipcMain.handle('close-region-capture', () => {
    regionCaptureGeneration += 1
    closeSelectionWindow()
    capturedImage = null
    saveImageWindow?.close()
    return true
  })

  // API copy ảnh cho giao diện
  ipcMain.handle('copy-image', (_event, imageData: string) => {
    capturedImage = nativeImage.createFromDataURL(imageData)

    return copyCapturedImage()
  })

  ipcMain.handle('copy-text', (_event, text: string) => {
    if (typeof text !== 'string' || text.length === 0) return false
    clipboard.writeText(text)
    return true
  })

  ipcMain.handle('capture-screen-ocr', async () => {
    const success = await captureScreen()
    if (success && capturedImage) showOcrResult(capturedImage)
    return success
  })

  // Đóng popover
  ipcMain.handle('close-popover', () => {
    mainWindow?.hide()
    return true
  })

  ipcMain.handle('get-ocr-result', () => {
    if (!ocrResult) throw new Error('Không có kết quả OCR để hiển thị.')
    return ocrResult
  })

  ipcMain.handle('close-ocr-result', () => {
    ocrWindow?.close()
    return true
  })

  createWindow()
  createTray()

  // Command trên macOS và Control trên Windows/Linux.
  const screenshotShortcutRegistered = globalShortcut.register('CommandOrControl+Shift+Z', () => {
    mainWindow?.hide()
    void createSelectionWindow('shortcut-image')
  })
  const ocrShortcutRegistered = globalShortcut.register('CommandOrControl+Shift+G', () => {
    mainWindow?.hide()
    void createSelectionWindow()
  })

  console.log('Đăng ký phím tắt chụp màn hình:', screenshotShortcutRegistered)
  console.log('Đăng ký phím tắt chụp vùng và OCR:', ocrShortcutRegistered)

  app.on('activate', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      showWindow()
    }
  })
})

// Giải phóng phím tắt khi thoát
app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  void ocrWorkerPromise?.then((worker) => worker.terminate())
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// Giải phóng icon khi thoát
app.on('before-quit', () => {
  tray?.destroy()
  tray = null
})
