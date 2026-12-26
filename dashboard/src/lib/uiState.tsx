import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { api } from './api'
import { consoleSync, registerBeforeBuildSwapFlush } from './liveUpdates'

const MISSING = Symbol('ui-state-missing')
const NOOP_SUBSCRIBE = () => () => {}
const MISSING_SNAPSHOT = () => MISSING
const IMMEDIATE_FLUSH_KEYS = new Set(['hideAmounts'])
const LOCAL_WRITE_PROTECT_MS = 5_000

function valuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
    try {
      return JSON.stringify(a) === JSON.stringify(b)
    } catch {
      return false
    }
  }
  return false
}

interface UiStateStore {
  getSnapshot: (key: string) => unknown
  subscribeKey: (key: string, listener: () => void) => () => void
  setKey: (key: string, value: unknown) => void
}

const UiStateContext = createContext<UiStateStore | null>(null)

export const UiStateProvider: React.FC<{
  initialState: Record<string, unknown>
  readOnly?: boolean
  children: React.ReactNode
}> = ({ initialState, readOnly = false, children }) => {
  const stateRef = useRef<Record<string, unknown> | null>(null)
  if (stateRef.current === null) {
    stateRef.current = { ...initialState }
  }

  const listenersRef = useRef<Map<string, Set<() => void>>>(new Map())
  const pendingRef = useRef<Record<string, unknown>>({})
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastWriteAtRef = useRef<number>(0)
  const lastSyncAtRef = useRef<number>(0)
  const writeSeqRef = useRef<number>(0)
  const inFlightFlushesRef = useRef<number>(0)
  const keyWriteAtRef = useRef<Map<string, number>>(new Map())
  const isFirstMountRef = useRef(true)
  const readOnlyRef = useRef(readOnly)
  readOnlyRef.current = readOnly

  const notifyKey = useCallback((key: string) => {
    const keyListeners = listenersRef.current.get(key)
    if (!keyListeners || keyListeners.size === 0) return
    for (const listener of keyListeners) {
      listener()
    }
  }, [])

  const applyExternalState = useCallback(
    (incoming: Record<string, unknown>, preservePending: boolean) => {
      const now = Date.now()
      const current = stateRef.current!
      const nextState: Record<string, unknown> = preservePending
        ? { ...incoming, ...pendingRef.current }
        : { ...incoming }

      // Never let a stale focus pull or bootstrap overwrite a key written locally within the last 5s
      for (const [k, writtenAt] of keyWriteAtRef.current.entries()) {
        if (now - writtenAt < LOCAL_WRITE_PROTECT_MS) {
          if (k in current) {
            nextState[k] = current[k]
          }
        } else {
          keyWriteAtRef.current.delete(k)
        }
      }

      const changedKeys: string[] = []

      const allKeys = new Set<string>([...Object.keys(current), ...Object.keys(nextState)])
      for (const key of allKeys) {
        const hadKey = key in current
        const hasNext = key in nextState
        if (!hasNext) {
          if (hadKey) {
            delete current[key]
            changedKeys.push(key)
          }
          continue
        }
        const nextVal = nextState[key]
        if (!hadKey || !valuesEqual(current[key], nextVal)) {
          current[key] = nextVal
          changedKeys.push(key)
        }
      }

      for (const key of changedKeys) {
        notifyKey(key)
      }
    },
    [notifyKey]
  )

  // Pull freshly refreshed server ui_state while preserving any unsent or recent local mutations
  useEffect(() => {
    if (isFirstMountRef.current) {
      isFirstMountRef.current = false
      return
    }
    if (!initialState || Object.keys(initialState).length === 0) return
    applyExternalState(initialState, true)
  }, [initialState, applyExternalState])

  // Real-time cross-tab & SSE sync for ui_state via the unified youros-sync channel
  useEffect(() => {
    if (readOnly) return
    return consoleSync.onUiStatePatch((patch) => {
      const current = stateRef.current!
      const now = Date.now()
      for (const [k, v] of Object.entries(patch)) {
        if (!(k in current) || !valuesEqual(current[k], v)) {
          current[k] = v
          keyWriteAtRef.current.set(k, now)
          notifyKey(k)
        }
      }
    })
  }, [readOnly, notifyKey])

  const flush = useCallback(
    (useKeepalive = false) => {
      if (readOnly) {
        pendingRef.current = {}
        return
      }
      const patch = pendingRef.current
      if (Object.keys(patch).length === 0) return
      pendingRef.current = {}
      lastWriteAtRef.current = Date.now()
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      inFlightFlushesRef.current += 1
      const done = () => {
        inFlightFlushesRef.current = Math.max(0, inFlightFlushesRef.current - 1)
      }
      if (useKeepalive) {
        fetch('/api/ui-state', {
          method: 'PATCH',
          credentials: 'same-origin',
          keepalive: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        })
          .catch(() => {})
          .finally(done)
      } else {
        api.patchUiState(patch).catch(() => {}).finally(done)
      }
    },
    [readOnly]
  )

  const flushRef = useRef(flush)
  flushRef.current = flush

  // Cross-host live sync: when returning focus to this browser tab, pull latest UI state from SQLite
  // Uses writeSeq + inFlightFlushes guards so an in-flight GET can NEVER overwrite a local Touch ID unlock!
  const pullFromServer = useCallback(() => {
    if (readOnly) return
    const now = Date.now()
    if (Object.keys(pendingRef.current).length > 0 || inFlightFlushesRef.current > 0) return
    if (now - lastWriteAtRef.current < 2500) return
    if (now - lastSyncAtRef.current < 2500) return
    lastSyncAtRef.current = now
    const seqAtStart = writeSeqRef.current
    api
      .getUiState()
      .then((res) => {
        if (
          res &&
          res.ui_state &&
          writeSeqRef.current === seqAtStart &&
          inFlightFlushesRef.current === 0 &&
          Object.keys(pendingRef.current).length === 0
        ) {
          applyExternalState(res.ui_state, false)
        }
      })
      .catch(() => {})
  }, [readOnly, applyExternalState])

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') flush(true)
      else if (document.visibilityState === 'visible') pullFromServer()
    }
    const onUnload = () => flush(true)
    const onFocus = () => pullFromServer()
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', onUnload)
    window.addEventListener('focus', onFocus)
    const unsubSwapFlush = registerBeforeBuildSwapFlush(onUnload)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', onUnload)
      window.removeEventListener('focus', onFocus)
      unsubSwapFlush()
      flush(true)
    }
  }, [flush, pullFromServer])

  const store = useMemo<UiStateStore>(
    () => ({
      getSnapshot(key: string) {
        const current = stateRef.current!
        if (key in current && current[key] !== undefined) {
          return current[key]
        }
        return MISSING
      },
      subscribeKey(key: string, listener: () => void) {
        let keyListeners = listenersRef.current.get(key)
        if (!keyListeners) {
          keyListeners = new Set()
          listenersRef.current.set(key, keyListeners)
        }
        keyListeners.add(listener)
        return () => {
          keyListeners!.delete(listener)
          if (keyListeners!.size === 0) {
            listenersRef.current.delete(key)
          }
        }
      },
      setKey(key: string, value: unknown) {
        const current = stateRef.current!
        if (key in current && Object.is(current[key], value)) {
          return
        }
        const now = Date.now()
        current[key] = value
        writeSeqRef.current += 1
        lastWriteAtRef.current = now
        keyWriteAtRef.current.set(key, now)
        notifyKey(key)
        if (readOnlyRef.current) return
        consoleSync.broadcastUiStatePatch({ [key]: value })
        pendingRef.current[key] = value
        if (timerRef.current) {
          clearTimeout(timerRef.current)
          timerRef.current = null
        }
        if (IMMEDIATE_FLUSH_KEYS.has(key)) {
          flushRef.current(false)
        } else {
          timerRef.current = setTimeout(() => flushRef.current(false), 250)
        }
      },
    }),
    [notifyKey]
  )

  return <UiStateContext.Provider value={store}>{children}</UiStateContext.Provider>
}

export function usePersistedState<T>(key: string, defaultValue: T): [T, React.Dispatch<React.SetStateAction<T>>] {
  const store = useContext(UiStateContext)
  const [fallback, setFallback] = useState<T>(defaultValue)

  const subscribe = useCallback(
    (onStoreChange: () => void) => (store ? store.subscribeKey(key, onStoreChange) : () => {}),
    [store, key]
  )

  const getSnapshot = useCallback(
    () => (store ? store.getSnapshot(key) : MISSING),
    [store, key]
  )

  const snapshot = useSyncExternalStore(
    store ? subscribe : NOOP_SUBSCRIBE,
    store ? getSnapshot : MISSING_SNAPSHOT
  )

  const currentValue: T = store
    ? snapshot === MISSING
      ? defaultValue
      : (snapshot as T)
    : fallback

  const latestRef = useRef<T>(currentValue)
  latestRef.current = currentValue

  const setValue: React.Dispatch<React.SetStateAction<T>> = useCallback(
    (updater) => {
      const prev = store
        ? (() => {
            const s = store.getSnapshot(key)
            return s === MISSING ? latestRef.current : (s as T)
          })()
        : latestRef.current
      const next = typeof updater === 'function' ? (updater as (prev: T) => T)(prev) : updater
      latestRef.current = next
      if (store) {
        store.setKey(key, next)
      } else {
        setFallback(next)
      }
    },
    [store, key]
  )

  return [currentValue, setValue]
}

export function useUiStateSetKey(): (key: string, value: unknown) => void {
  const store = useContext(UiStateContext)
  return useCallback(
    (key: string, value: unknown) => {
      store?.setKey(key, value)
    },
    [store]
  )
}
