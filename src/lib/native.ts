/** The habits of a web page that a Mac app does not have. */
export function actNative() {
  const root = document.documentElement;
  if (!window.__PANEL__) root.dataset.window = "main";

  // A window that is not in front goes quiet, as every Mac window does.
  const front = () => (root.dataset.inactive = document.hasFocus() ? "" : "true");
  window.addEventListener("focus", front);
  window.addEventListener("blur", front);
  front();

  const typing = (t: EventTarget | null) =>
    t instanceof HTMLElement && (t.closest("input, textarea, .selectable") !== null || t.isContentEditable);

  // No page menu (Reload, Back), except where text can be copied or typed.
  window.addEventListener("contextmenu", (e) => {
    if (!typing(e.target)) e.preventDefault();
  });
  // Nothing in the interface can be dragged out as a link or a picture.
  window.addEventListener("dragstart", (e) => {
    if (!typing(e.target)) e.preventDefault();
  });
  // Pinch and Ctrl-scroll would zoom the page, which no native view does.
  window.addEventListener("wheel", (e) => e.ctrlKey && !(e.target instanceof HTMLCanvasElement) && e.preventDefault(), {
    passive: false,
  });
}
