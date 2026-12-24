import { useEffect, useRef, type RefObject } from "react";

/**
 * Keyboard behaviour of an open `role="menu"`: focus starts on the first item,
 * arrows, Home and End move, Escape and Tab close it. Focus returns to the
 * control that opened it unless the chosen item moved it elsewhere.
 */
export function useMenu(
  menu: RefObject<HTMLElement | null>,
  open: boolean,
  close: () => void,
) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const items = () => [
      ...(menu.current?.querySelectorAll<HTMLElement>(
        '[role="menuitem"]:not(:disabled), [role="menuitemradio"]:not(:disabled)',
      ) || []),
    ];
    items()[0]?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" || event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
        opener?.focus();
        return;
      }
      const all = items();
      const at = all.indexOf(document.activeElement as HTMLElement);
      const next =
        event.key === "ArrowDown"
          ? at + 1
          : event.key === "ArrowUp"
            ? at < 0
              ? all.length - 1
              : at - 1
            : event.key === "Home"
              ? 0
              : event.key === "End"
                ? all.length - 1
                : undefined;
      if (next === undefined || !all.length) return;
      event.preventDefault();
      event.stopPropagation();
      all[(next + all.length) % all.length]!.focus();
    };
    const outside = (event: MouseEvent) => {
      const target = event.target as Node;
      // The opener toggles the menu itself.
      if (menu.current?.contains(target) || opener?.contains(target)) return;
      closeRef.current();
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("mousedown", outside);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("mousedown", outside);
      // The menu took focus away with it: put it back where it came from.
      if (document.activeElement === document.body && opener?.isConnected)
        opener.focus();
    };
  }, [open, menu]);
}
