import { ConnectionProvider, WalletProvider } from '@solana/wallet-adapter-react'
import { AnimatePresence, motion, MotionConfig } from 'motion/react'
import { Route, Switch, useLocation } from 'wouter'
import { connection } from './lib/chain'
import { Nav } from './components/Nav'
import { TxProvider } from './components/TxIsland'
import { Home } from './pages/Home'
import { MarketPage } from './pages/Market'
import { Create } from './pages/Create'
import { Portfolio } from './pages/Portfolio'
import { ease } from './components/ui'
import { Footer } from './components/Footer'

export default function App() {
  return (
    <ConnectionProvider endpoint={connection.rpcEndpoint} config={{ commitment: 'confirmed' }}>
      <WalletProvider wallets={[]} autoConnect>
        <MotionConfig reducedMotion="user">
          <TxProvider>
            <div className="halo" />
            <div className="grain" />
            <div className="relative z-10 flex min-h-[100dvh] flex-col">
              <Nav />
              <Pages />
              <Footer />
            </div>
          </TxProvider>
        </MotionConfig>
      </WalletProvider>
    </ConnectionProvider>
  )
}

function Pages() {
  const [loc] = useLocation()
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.main
        key={loc.split('/')[1] + (loc.startsWith('/m/') ? loc : '')}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -6 }}
        transition={{ duration: 0.35, ease }}
        className="mx-auto w-full max-w-6xl flex-1 px-4 pb-24 sm:px-6"
      >
        <Switch location={loc}>
          <Route path="/" component={Home} />
          <Route path="/m/:address">{(p) => <MarketPage address={p.address} />}</Route>
          <Route path="/new" component={Create} />
          <Route path="/me" component={Portfolio} />
          <Route>
            <div className="py-32 text-center text-muted">Nothing here.</div>
          </Route>
        </Switch>
      </motion.main>
    </AnimatePresence>
  )
}
