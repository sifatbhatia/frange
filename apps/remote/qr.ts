import QRCode from 'qrcode'

export function pairingMatrix(url: string) {
  const matrix = QRCode.create(url).modules
  return Array.from({ length: matrix.size }, (_, y) =>
    Array.from({ length: matrix.size }, (_, x) => matrix.get(y, x) ? '1' : '0').join(''))
}
