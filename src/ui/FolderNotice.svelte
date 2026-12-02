<script lang="ts">
  /**
   * The data folder the browser let go of, said on the page and not only in
   * the settings sheet.
   *
   * After a reload Chrome may withdraw the permission on the folder the
   * sentences live in (@lautstark/sicherung's Ablage). The page then goes on
   * showing the browser's copy — possibly older than the folder — and the only
   * sentence saying why was in Einstellungen → „Deine Daten", which is the one
   * place nobody looks while something on the page is wrong.
   *
   * The notice is sicherung's `FolderAccess`, the same in every Lautstark
   * programme; it draws nothing while the folder works. mitreden has no
   * METACOM, so there is one gate. What is this page's is what happens after
   * the press: the folder is read again and the list redrawn — no reload, as
   * the watch and „Deine Daten" do it here — and the watch main.ts arms only
   * for a folder that answered at start is armed now. ui/following.ts has both.
   */
  import FolderAccess from '@lautstark/sicherung/svelte/FolderAccess';
  import { ablageGate, type Gate } from '@lautstark/sicherung/folder-access';
  import { ablage } from '../db/folder.ts';
  import { followFolder, pullAndDraw } from './following.ts';
  import { lang } from './words.svelte.ts';

  const gates = [ablageGate(ablage)];

  async function restored(granted: Gate[]): Promise<void> {
    if (!granted.some((gate) => gate.holds === 'data')) return;
    await pullAndDraw();
    await followFolder();
  }
</script>

<!-- `lang()` is a rune: the page switches language without a reload, and the
     notice follows it like every other sentence here. -->
<FolderAccess id="folderAccess" {gates} {restored} lang={lang()} />
