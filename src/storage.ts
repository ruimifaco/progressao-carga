import type { AppData } from './model.ts'
import { seed } from './seed.ts'

const STORE = 'dados'
const KEY = 'app'
let database: Promise<IDBDatabase> | undefined

function open() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('progressao-de-carga', 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  return database
}

export async function update(change?: (data: AppData) => void | AppData): Promise<AppData> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, 'readwrite')
    const store = transaction.objectStore(STORE)
    const request = store.get(KEY)
    let result: AppData
    transaction.oncomplete = () => resolve(result)
    transaction.onabort = () => reject(transaction.error ?? new Error('A gravação foi interrompida.'))
    request.onsuccess = () => {
      try {
        const previous = request.result as AppData | undefined
        const current = previous ?? seed()
        result = change?.(current) ?? current
        if (!previous || change) store.put(result, KEY)
      } catch (error) {
        reject(error)
        transaction.abort()
      }
    }
  })
}
