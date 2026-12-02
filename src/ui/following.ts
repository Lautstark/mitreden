/**
 * The folder, read again and followed — from two places now.
 *
 * main.ts did both at boot and nothing else did: it pulled once, and armed the
 * watch only for a folder that answered at start. A folder whose permission
 * the browser had withdrawn between visits answered nothing — `adopted()`
 * cannot read the mark without permission — so it got neither, and when
 * FolderNotice.svelte later gets the permission back, it needs both. One
 * helper each, so the two callers cannot drift apart.
 */
import { pullFromFolder } from '../db/mirror.ts';
import { adopted, watchFolder } from '../db/folder.ts';
import { load } from './store.svelte.ts';

/** Replace the browser's copy with the folder's, and draw what that left. */
export async function pullAndDraw(): Promise<void> {
  await pullFromFolder();
  await load();
}

/**
 * Watch a folder that is the store for somebody else's edits.
 *
 * Safe to call twice — boot and a restored permission can both get here — and
 * the guard is the package's rather than a flag here: `Ablage.watch()` stops
 * whatever timer it was running before it starts the next, so there is only
 * ever one. A flag would also go stale the moment „Deine Daten" lets the folder
 * go, because `forget()` stops the timer without telling anybody.
 */
export async function followFolder(): Promise<void> {
  if (await adopted()) watchFolder(() => void pullAndDraw());
}
