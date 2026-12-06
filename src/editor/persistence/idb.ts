/*
 * editor/persistence/idb.ts — a tiny promise wrapper over one IndexedDB
 * object store, used as a key-value store.
 *
 * Projects are many files, so the working copy (and the remembered folder
 * handle, which only IndexedDB can hold) live here, not in localStorage.
 * Every call opens the database once and reuses it.
 */

const DB = 'arboretum'
const STORE = 'kv'

let opening: Promise<IDBDatabase> | null = null

function db(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return opening
}

function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(d => new Promise<T>((resolve, reject) => {
    const req = f(d.transaction(STORE, mode).objectStore(STORE))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  }))
}

export const idbAvailable = (): boolean => typeof indexedDB !== 'undefined'
export const idbGet = <T>(key: string): Promise<T | undefined> => run('readonly', s => s.get(key) as IDBRequest<T | undefined>)
export const idbSet = (key: string, value: unknown): Promise<IDBValidKey> => run('readwrite', s => s.put(value, key))
export const idbDelete = (key: string): Promise<undefined> => run('readwrite', s => s.delete(key))
