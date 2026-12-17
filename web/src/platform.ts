// Small browser helpers (dialogs, files, links).

export async function confirmDialog(message: string, title = "finanzbear"): Promise<boolean> {
  void title;
  return window.confirm(message);
}

/** Lets the user save a generated file (download). */
export async function saveFile(bytes: Uint8Array, filename: string, mime: string): Promise<boolean> {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}

/** Lets the user pick a text file (e.g. a .kostenplan export). */
export function pickTextFile(accept: string): Promise<{ name: string; text: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = async () => {
      const file = input.files?.[0];
      resolve(file ? { name: file.name, text: await file.text() } : null);
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** Opens an external link in a new tab. */
export async function openExternal(url: string) {
  window.open(url, "_blank", "noopener");
}
