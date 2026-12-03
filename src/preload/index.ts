import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

const api = {
  platform: process.platform,

  getAutoLaunch: () => ipcRenderer.invoke('get-auto-launch'),

  setAutoLaunch: (enable: boolean) => ipcRenderer.invoke('set-auto-launch', enable),

  isDevMode: () => ipcRenderer.invoke('is-dev-mode'),

  captureScreen: () => ipcRenderer.invoke('capture-screen'),

  captureScreenOcr: () => ipcRenderer.invoke('capture-screen-ocr'),

  copyImage: (imageData: string) => ipcRenderer.invoke('copy-image', imageData),

  copyText: (text: string) => ipcRenderer.invoke('copy-text', text),

  closePopover: () => ipcRenderer.invoke('close-popover'),

  startRegionCapture: () => ipcRenderer.invoke('start-region-capture'),

  startRegionImageCapture: () => ipcRenderer.invoke('start-region-image-capture'),

  captureRegion: (region: { x: number; y: number; width: number; height: number }) =>
    ipcRenderer.invoke('capture-region', region),

  captureRegionImage: (region: { x: number; y: number; width: number; height: number }) =>
    ipcRenderer.invoke('capture-region-image', region),

  captureShortcutRegionImage: (region: { x: number; y: number; width: number; height: number }) =>
    ipcRenderer.invoke('capture-shortcut-region-image', region),

  saveCapturedImage: () => ipcRenderer.invoke('save-captured-image'),

  copyAndCloseShortcutCapture: () => ipcRenderer.invoke('copy-and-close-shortcut-capture'),

  closeRegionCapture: () => ipcRenderer.invoke('close-region-capture'),

  getOcrResult: () => ipcRenderer.invoke('get-ocr-result'),

  onOcrResultUpdated: (callback: (result: OcrResult) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, result: OcrResult): void =>
      callback(result)
    ipcRenderer.on('ocr-result-updated', listener)
    return () => ipcRenderer.removeListener('ocr-result-updated', listener)
  },

  closeOcrResult: () => ipcRenderer.invoke('close-ocr-result')
}

type OcrResult = {
  image: string
  text: string
  loading: boolean
  error: string | null
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore -- context bridge is unavailable when isolation is disabled
  window.electron = electronAPI

  // @ts-ignore -- context bridge is unavailable when isolation is disabled
  window.api = api
}
