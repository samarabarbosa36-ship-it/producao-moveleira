/** Rascunho da medição guardado no aparelho (IndexedDB): fechar a tela ou acabar a bateria não perde as fotos. */
const DB = 'pm-medicao';
const STORE = 'rascunho';

function open(): Promise<IDBDatabase> {
  return new Promise((ok, fail) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
}

export async function loadDraft<T>(key: string): Promise<T | null> {
  try {
    const db = await open();
    return await new Promise<T | null>((ok) => {
      const r = db.transaction(STORE).objectStore(STORE).get(key);
      r.onsuccess = () => ok((r.result as T) ?? null);
      r.onerror = () => ok(null);
    });
  } catch {
    return null;
  }
}

export async function saveDraft(key: string, value: unknown) {
  try {
    const db = await open();
    await new Promise<void>((ok) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => ok();
      tx.onerror = () => ok();
    });
  } catch {
    /* navegador sem IndexedDB: fica só na tela */
  }
}

export const clearDraft = (key: string) => saveDraft(key, null);
