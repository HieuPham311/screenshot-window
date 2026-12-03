import { ElectronAPI } from '@electron-toolkit/preload'

declare global {
  interface Window {
    electron: ElectronAPI

    api: {
      platform: 'aix' | 'darwin' | 'freebsd' | 'linux' | 'openbsd' | 'sunos' | 'win32'

      getAutoLaunch: () => Promise<boolean>

      setAutoLaunch: (enable: boolean) => Promise<boolean>

      isDevMode: () => Promise<boolean>

      captureScreen: () => Promise<
        {
          name: string
          image: string
        }[]
      >

      captureScreenOcr: () => Promise<boolean>

      copyImage: (imageData: string) => Promise<boolean>

      copyText: (text: string) => Promise<boolean>

      closePopover: () => Promise<boolean>

      startRegionCapture: () => Promise<boolean>

      startRegionImageCapture: () => Promise<boolean>

      captureRegion: (region: {
        x: number
        y: number
        width: number
        height: number
      }) => Promise<boolean>

      captureRegionImage: (region: {
        x: number
        y: number
        width: number
        height: number
      }) => Promise<boolean>

      captureShortcutRegionImage: (region: {
        x: number
        y: number
        width: number
        height: number
      }) => Promise<boolean>

      saveCapturedImage: () => Promise<boolean>

      copyAndCloseShortcutCapture: () => Promise<boolean>

      closeRegionCapture: () => Promise<boolean>

      getOcrResult: () => Promise<{
        image: string
        text: string
        loading: boolean
        error: string | null
      }>

      onOcrResultUpdated: (
        callback: (result: {
          image: string
          text: string
          loading: boolean
          error: string | null
        }) => void
      ) => () => void

      closeOcrResult: () => Promise<boolean>
    }
  }
}
