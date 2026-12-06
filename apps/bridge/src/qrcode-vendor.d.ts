declare module 'qrcode-terminal/vendor/QRCode/index.js' {
  export default class QRCode {
    constructor(typeNumber: number, errorCorrectLevel: string)
    typeNumber: number
    moduleCount: number
    addData(data: string): void
    make(): void
    isDark(row: number, col: number): boolean
  }
}
declare module 'qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel.js' {
  const levels: { L: string; M: string; Q: string; H: string }
  export default levels
}
