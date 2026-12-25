/** A selection never holds a folder together with something inside it. */
export function isInside(path: string, folder: string): boolean {
  if (folder === "/") return path !== "/";
  return path.startsWith(folder + "/");
}

/** Add `path`: anything inside it, and any folder that holds it, leaves the selection. */
export function add(selection: string[], path: string): string[] {
  const kept = selection.filter((p) => p !== path && !isInside(p, path) && !isInside(path, p));
  return [...kept, path];
}

export function toggle(selection: string[], path: string): string[] {
  return selection.includes(path) ? selection.filter((p) => p !== path) : add(selection, path);
}

/** True when `path` is selected or sits inside a selected folder. */
export function covered(selection: string[], path: string): boolean {
  return selection.some((p) => p === path || isInside(path, p));
}
