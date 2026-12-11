import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../../src/App';
import { calls, changeUser, cid, inv, resolveInitial, emitInitial, pauseAlias, resolveAlias, TOKEN_A, TOKEN_B } from './mock-supabase';
import { motionConfig } from '../../src/modalLayer';
// Fixture storage never reads/writes actual browser preferences, drafts or IndexedDB.
function storage() { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: any) => m.set(k, String(v)), removeItem: (k: string) => m.delete(k), clear: () => m.clear(), key: (n: number) => [...m.keys()][n] ?? null, get length() { return m.size; } }; }
Object.defineProperty(window, 'localStorage', { value: storage(), configurable: true });
Object.defineProperty(window, 'sessionStorage', { value: storage(), configurable: true });
Object.defineProperty(window, 'indexedDB', { value: { open() { throw Error('Synthetic fixture: real cache disabled'); }, deleteDatabase() { const r: any = {}; queueMicrotask(() => r.onsuccess?.()); return r; } }, configurable: true });
localStorage.setItem('lang', 'da');
localStorage.setItem('nameHintSeen', '1');
// Simulates a fixed theme saved by an older Rolff version (system-theme.test.cjs).
if ((window as any).__QA_OLD_THEME) localStorage.setItem('theme', (window as any).__QA_OLD_THEME);
// App lock fixture (tests/app-lock): a lock record already on the device, as after an earlier session.
if ((window as any).__QA_LOCK) localStorage.setItem('rolff.appLock', JSON.stringify((window as any).__QA_LOCK));
let root = createRoot(document.getElementById('root')!);
const strict = new URLSearchParams(location.search).has('strict');
root.render(strict ? <React.StrictMode><App /></React.StrictMode> : <App />);
(window as any).QA = { calls, changeUser, cid, inv, resolveInitial, emitInitial, pauseAlias, resolveAlias, TOKEN_A, TOKEN_B, setMotion: (on: boolean) => { motionConfig.enabled = on; }, unmount: () => root.unmount(), strict };
