import type { Page } from "@playwright/test";

/**
 * Remembered folders whose permission the browser has withdrawn, without a
 * real folder.
 *
 * A test cannot pick a folder - `showDirectoryPicker` wants a real directory
 * and a real gesture - and a real handle cannot be stored either: Chromium
 * 153.0.8010.12, the one Playwright 1.63 installs, kills the renderer on the
 * first IndexedDB read of a stored FileSystemHandle. A plain object survives
 * IndexedDB but loses every method on the way through.
 *
 * A `File` survives with its prototype. So what is stored as a "handle" here
 * is `new File([], name)`, and `File.prototype` is given what a directory
 * handle answers: the two permission calls, and an in-memory folder under it
 * kept in localStorage so it outlives a reload. Nothing else in the page calls
 * those names on a File. The app's own code - sicherung's Ablage - runs
 * unchanged over it, including `restore()` finding the permission gone and
 * `requestPermission()` putting it back.
 *
 * `asked()` lists the folders the page requested permission for, in order.
 */
const KEY = "e2e.folders";

export interface FakeState {
  permission: Record<string, PermissionState>;
  dirs: string[];
  files: Record<string, string>;
  asked: string[];
}

function install(key: string): void {
  type State = FakeState;
  const load = (): State => JSON.parse(localStorage.getItem(key) ?? "null")
    ?? { permission: {}, dirs: [], files: {}, asked: [] };
  const save = (s: State) => localStorage.setItem(key, JSON.stringify(s));
  const notFound = (name: string) => new DOMException(`${name} was not found`, "NotFoundError");
  const rootOf = (path: string) => path.split("/")[0]!;
  const children = (path: string) => {
    const s = load();
    const under = (p: string) => p.startsWith(`${path}/`) && !p.slice(path.length + 1).includes("/");
    return [
      ...s.dirs.filter(under).map((p) => new Dir(p)),
      ...Object.keys(s.files).filter(under).map((p) => new Leaf(p)),
    ];
  };
  const allowed = (path: string) => {
    if (load().permission[rootOf(path)] !== "granted") {
      throw new DOMException("The request is not allowed", "NotAllowedError");
    }
  };

  class Leaf {
    readonly kind = "file";
    constructor(readonly path: string) {}
    get name() { return this.path.split("/").at(-1)!; }
    async getFile() {
      allowed(this.path);
      return new File([load().files[this.path] ?? ""], this.name, { type: "application/json" });
    }
    async createWritable() {
      allowed(this.path);
      const path = this.path;
      let text = "";
      return {
        async write(data: unknown) { text = typeof data === "string" ? data : await (data as Blob).text(); },
        async close() { const s = load(); s.files[path] = text; save(s); },
        async abort() {},
      };
    }
  }

  class Dir {
    readonly kind = "directory";
    constructor(readonly path: string) {}
    get name() { return this.path.split("/").at(-1)!; }
    async getDirectoryHandle(name: string, options?: { create?: boolean }) {
      allowed(this.path);
      const path = `${this.path}/${name}`;
      const s = load();
      if (!s.dirs.includes(path)) {
        if (!options?.create) throw notFound(name);
        s.dirs.push(path);
        save(s);
      }
      return new Dir(path);
    }
    async getFileHandle(name: string, options?: { create?: boolean }) {
      allowed(this.path);
      const path = `${this.path}/${name}`;
      const s = load();
      if (!(path in s.files)) {
        if (!options?.create) throw notFound(name);
        s.files[path] = "";
        save(s);
      }
      return new Leaf(path);
    }
    async removeEntry(name: string) {
      allowed(this.path);
      const path = `${this.path}/${name}`;
      const s = load();
      if (!(path in s.files) && !s.dirs.includes(path)) throw notFound(name);
      delete s.files[path];
      s.dirs = s.dirs.filter((p) => p !== path && !p.startsWith(`${path}/`));
      save(s);
    }
    async *keys() { allowed(this.path); for (const c of children(this.path)) yield c.name; }
    async *values() { allowed(this.path); for (const c of children(this.path)) yield c; }
    async *entries() { allowed(this.path); for (const c of children(this.path)) yield [c.name, c] as const; }
    async isSameEntry(other: unknown) { return (other as Dir)?.path === this.path; }
  }

  /* The root: a File stored in IndexedDB, answering as a directory. */
  const as = (file: File) => new Dir(file.name);
  const proto = File.prototype as unknown as Record<string, unknown>;
  Object.assign(proto, {
    async queryPermission(this: File) { return load().permission[this.name] ?? "prompt"; },
    async requestPermission(this: File) {
      const s = load();
      s.asked.push(this.name);
      s.permission[this.name] = "granted";
      save(s);
      return "granted";
    },
    getDirectoryHandle(this: File, n: string, o?: { create?: boolean }) { return as(this).getDirectoryHandle(n, o); },
    getFileHandle(this: File, n: string, o?: { create?: boolean }) { return as(this).getFileHandle(n, o); },
    removeEntry(this: File, n: string) { return as(this).removeEntry(n); },
    keys(this: File) { return as(this).keys(); },
    values(this: File) { return as(this).values(); },
    entries(this: File) { return as(this).entries(); },
    async isSameEntry(this: File, other: unknown) { return (other as File)?.name === this.name; },
  });
}

/** Installs the fake on every page load from here on. Call before `goto`. */
export async function fakeFolders(page: Page): Promise<void> {
  await page.addInitScript(install, KEY);
}

/** The folder tree and permissions, written as a reload will find them. */
export async function writeFolders(page: Page, state: Partial<FakeState>): Promise<void> {
  await page.evaluate(({ key, state }) => {
    const was = JSON.parse(localStorage.getItem(key) ?? "null")
      ?? { permission: {}, dirs: [], files: {}, asked: [] };
    localStorage.setItem(key, JSON.stringify({ ...was, ...state }));
  }, { key: KEY, state });
}

export async function readFolders(page: Page): Promise<FakeState> {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "null"), KEY);
}

/** Puts a root, as a File, where an Ablage remembers its folder:
 *  @lautstark/sicherung's own database, store `folders`, key `ablage:<app>`. */
export async function rememberDataFolder(page: Page, app: string, root: string): Promise<void> {
  await page.evaluate(({ app, root }) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open("lautstark-sicherung", 1);
    open.onupgradeneeded = () => {
      for (const name of ["folders", "marks"]) {
        if (!open.result.objectStoreNames.contains(name)) open.result.createObjectStore(name);
      }
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction("folders", "readwrite");
      tx.objectStore("folders").put(new File([], root), `ablage:${app}`);
      tx.oncomplete = () => { open.result.close(); resolve(); };
      tx.onerror = () => reject(tx.error);
    };
  }), { app, root });
}
