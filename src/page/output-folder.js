/* output-folder.js — the common save rule for the browser tools in
   Documents\Projects: each tool saves into the "output" folder inside its own
   project folder, never into Downloads or onto the Desktop.

   OutputFolder.save(tool, folderHint, name, data, mime)
     tool        a short key ('phone-stand'); the chosen folder is remembered per tool
     folderHint  the folder to pick, shown on the first save
                 ('Documents\\Projects\\CNC\\phone-stand\\output')
     name, data  the file name and its contents (text or Blob)
   Returns a promise of a message to show, or null if the user cancelled.

   The first save asks for the folder once (Edge/Chrome's folder dialog). The
   choice is kept in the browser (IndexedDB), and later saves go straight
   there; Edge may ask once per session to allow editing it. Browsers without
   folder access get an ordinary download instead.

   OutputFolder.forget(tool) makes the next save ask again.
   Copy this file next to a tool's page and load it with <script src>; it is
   the same file in every tool (the master is Documents\Projects\output-folder.js). */
(function () {
  'use strict';
  const DB = 'output-folders', STORE = 'dirs';

  function db() {
    return new Promise((ok, fail) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    });
  }
  async function getDir(tool) {
    try {
      const d = await db();
      return await new Promise(ok => {
        const q = d.transaction(STORE).objectStore(STORE).get(tool);
        q.onsuccess = () => ok(q.result || null);
        q.onerror = () => ok(null);
      });
    } catch (e) { return null; }
  }
  async function putDir(tool, handle) {
    try {
      const d = await db();
      await new Promise(ok => {
        const t = d.transaction(STORE, 'readwrite');
        if (handle) t.objectStore(STORE).put(handle, tool); else t.objectStore(STORE).delete(tool);
        t.oncomplete = ok; t.onerror = ok;
      });
    } catch (e) { /* the folder just isn't remembered */ }
  }

  function download(name, data, mime) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: mime || 'text/plain' }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function folder(tool, folderHint) {
    let dir = await getDir(tool);
    if (dir) {
      let perm = await dir.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') perm = await dir.requestPermission({ mode: 'readwrite' });
      if (perm === 'granted') return dir;
    }
    // a banner while the folder dialog is open (an alert() here could use up
    // the click that the browser requires before it opens the dialog)
    const b = document.createElement('div');
    b.textContent = 'Choose where this tool saves its files: pick ' + folderHint +
                    ' (asked once; later saves go straight there)';
    b.style.cssText = 'position:fixed;left:0;right:0;top:0;z-index:99999;padding:12px 16px;background:#fd4;' +
      'color:#111;font:bold 14px system-ui,sans-serif;text-align:center';
    document.body.appendChild(b);
    try {
      dir = await window.showDirectoryPicker({ id: tool.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32),
                                               mode: 'readwrite', startIn: 'documents' });
    } finally {
      b.remove();
    }
    await putDir(tool, dir);
    return dir;
  }

  // saves run one after another, so several files from one click ask for the
  // folder only once
  let queue = Promise.resolve();
  function save(tool, folderHint, name, data, mime) {
    const next = queue.then(() => saveNow(tool, folderHint, name, data, mime));
    queue = next.catch(() => null);
    return next;
  }

  async function saveNow(tool, folderHint, name, data, mime) {
    // a phone or tablet: a plain download, where its other apps look for files
    const touch = !!window.matchMedia && matchMedia('(pointer:coarse)').matches;
    if (touch || !window.showDirectoryPicker) {
      download(name, data, mime);
      return touch ? `${name} is in your downloads` : `${name} went to the browser's download folder (use Edge to save into ${folderHint})`;
    }
    try {
      const dir = await folder(tool, folderHint);
      const fh = await dir.getFileHandle(name, { create: true });
      const w = await fh.createWritable();
      await w.write(data);
      await w.close();
      return `Saved ${dir.name}\\${name}`;
    } catch (e) {
      if (e && e.name === 'AbortError') return null;        // dialog cancelled
      await putDir(tool, null);                             // ask again next time
      download(name, data, mime);
      return `Couldn't save into the output folder (${e && e.message}); ${name} was downloaded instead`;
    }
  }

  // a short notice in the corner (for tools without a status line of their own)
  function toast(msg) {
    if (!msg) return;
    const t = document.createElement('div');
    t.textContent = msg;
    // on a phone: across the screen, above the tabs at the bottom and the Undo bar
    const u = document.getElementById('undo'), up = u && !u.hidden ? u.offsetHeight + 8 : 0;
    t.style.cssText = (innerWidth < 600 ? `position:fixed;left:10px;right:10px;bottom:calc(${76 + up}px + env(safe-area-inset-bottom,0px))` : 'position:fixed;right:16px;bottom:16px;max-width:420px') +
      ';z-index:99999;padding:10px 14px;' +
      'background:#223;color:#eef;border:1px solid #556;border-radius:6px;font:13px system-ui,sans-serif;' +
      'box-shadow:0 2px 10px rgba(0,0,0,.4)';
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 5000);
  }

  // save + toast: a drop-in for a tool's old download(name, text, type)
  function saveAndTell(tool, folderHint, name, data, mime) {
    return save(tool, folderHint, name, data, mime).then(m => { toast(m); return m; });
  }

  // the output folder itself (asks the first time), for tools that make
  // their own subfolders; rejects with AbortError if the dialog is cancelled
  function dir(tool, folderHint) {
    const next = queue.then(() => folder(tool, folderHint));
    queue = next.catch(() => null);
    return next;
  }

  window.OutputFolder = { save, saveAndTell, dir, toast, forget: tool => putDir(tool, null), download };
})();
