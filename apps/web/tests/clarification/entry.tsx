import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../../src/App';
import { setPendingPlan, setCurrentPlan, setNextSend, calls, changeUser, cid, resolveInitial, emitInitial, pauseAlias, resolveAlias, TOKEN_A, TOKEN_B, holdSends, releaseSends, setPendingInvites, setInviteDelay, allowMemberInvite, setRecoverResult, setDeleteResult, setExportResult, receiveMessage } from './mock-supabase';
import { setContactEmailPicker, uniqueEmails, getContactEmailPicker, clearInviteEmailDrafts } from '../../src/native/contactPicker';
import { motionConfig } from '../../src/modalLayer';
// Fixture storage never reads/writes actual browser preferences, drafts or IndexedDB.
function storage() { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: any) => m.set(k, String(v)), removeItem: (k: string) => m.delete(k), clear: () => m.clear(), key: (n: number) => [...m.keys()][n] ?? null, get length() { return m.size; } }; }
Object.defineProperty(window, 'localStorage', { value: storage(), configurable: true });
Object.defineProperty(window, 'sessionStorage', { value: storage(), configurable: true });
Object.defineProperty(window, 'indexedDB', { value: { open() { throw Error('Synthetic fixture: real cache disabled'); }, deleteDatabase() { const r: any = {}; queueMicrotask(() => r.onsuccess?.()); return r; } }, configurable: true });
localStorage.setItem('lang', 'da');
localStorage.setItem('nameHintSeen', '1');
let root = createRoot(document.getElementById('root')!);
const strict = new URLSearchParams(location.search).has('strict');
root.render(strict ? <React.StrictMode><App /></React.StrictMode> : <App />);
(window as any).QA = { setPendingPlan, setCurrentPlan, setPendingInvites, setInviteDelay, allowMemberInvite, setNextSend, holdSends, releaseSends, calls, changeUser, cid, resolveInitial, emitInitial, pauseAlias, resolveAlias, TOKEN_A, TOKEN_B, setRecoverResult, setDeleteResult, setExportResult, receiveMessage, setContactEmailPicker, uniqueEmails, getContactEmailPicker, clearInviteEmailDrafts, setMotion: (on: boolean) => { motionConfig.enabled = on; }, unmount: () => root.unmount(), strict };
