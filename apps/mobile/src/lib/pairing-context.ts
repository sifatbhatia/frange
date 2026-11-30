import { createContext, useContext } from 'react'
import type { Pairing } from './pairing'

export interface PairingState {
  pairing: Pairing | null
  setPairing: (p: Pairing | null) => void
}

export const PairingContext = createContext<PairingState>({ pairing: null, setPairing: () => {} })

export function usePairing(): PairingState {
  return useContext(PairingContext)
}
