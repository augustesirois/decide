import { Buffer } from 'buffer'

// @solana/web3.js expects Node's Buffer.
;(globalThis as unknown as { Buffer: typeof Buffer }).Buffer ??= Buffer
