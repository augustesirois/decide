import {
  ComputeBudgetProgram,
  TransactionMessage,
  VersionedTransaction,
  type Keypair,
  type PublicKey,
  type TransactionInstruction,
} from '@solana/web3.js'
import type { WalletContextState } from '@solana/wallet-adapter-react'
import { connection, explainError } from './chain'

export type TxPhase = 'sign' | 'send' | 'done' | 'error'

/** Builds, simulates, signs, sends and confirms one transaction. Polls for confirmation (no websocket). */
export async function sendTx(
  wallet: WalletContextState,
  ixs: TransactionInstruction[],
  signers: Keypair[],
  onPhase: (p: TxPhase, info?: string) => void,
): Promise<string> {
  if (!wallet.publicKey || !wallet.signTransaction) throw new Error('Connect a wallet first')
  const payer: PublicKey = wallet.publicKey
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed')
  const all = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 60_000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000 }),
    ...ixs,
  ]
  const msg = new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: all })
  const tx = new VersionedTransaction(msg.compileToV0Message())

  // Fail early, with the program's own reason, before asking the wallet.
  const sim = await connection.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true })
  if (sim.value.err) {
    const logs = (sim.value.logs ?? []).join('\n')
    throw new Error(explainError(JSON.stringify(sim.value.err) + '\n' + logs))
  }

  onPhase('sign')
  if (signers.length) tx.sign(signers)
  const signed = await wallet.signTransaction(tx)
  onPhase('send')
  const raw = signed.serialize()
  const sig = await connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 })

  // Re-send every 2 s until confirmed or the blockhash expires.
  for (;;) {
    const st = await connection.getSignatureStatuses([sig])
    const s = st.value[0]
    if (s?.err) throw new Error(explainError(JSON.stringify(s.err)))
    if (s && (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized')) break
    const height = await connection.getBlockHeight('confirmed')
    if (height > lastValidBlockHeight) throw new Error('Took too long, try again')
    await new Promise((r) => setTimeout(r, 2000))
    connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {})
  }
  onPhase('done', sig)
  return sig
}
