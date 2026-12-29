// Optional "keep unlocked on this phone": stores the non extractable CryptoKey
// in IndexedDB. The raw key bytes can never be read back out of it.
const DB = 'idea-vault-keys';
const STORE = 'keys';

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export async function saveKey(id: string, key: CryptoKey) {
  try {
    const d = await db();
    await new Promise<void>((res, rej) => {
      const tx = d.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(key, id);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  } catch {
    /* some browsers refuse; the app simply asks for the passphrase next time */
  }
}

export async function loadKey(id: string): Promise<CryptoKey | null> {
  try {
    const d = await db();
    return await new Promise((res) => {
      const tx = d.transaction(STORE, 'readonly');
      const r = tx.objectStore(STORE).get(id);
      r.onsuccess = () => res((r.result as CryptoKey) || null);
      r.onerror = () => res(null);
    });
  } catch {
    return null;
  }
}

export async function forgetKeys() {
  try {
    const d = await db();
    await new Promise<void>((res) => {
      const tx = d.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      tx.oncomplete = () => res();
      tx.onerror = () => res();
    });
  } catch {
    /* nothing stored */
  }
}
