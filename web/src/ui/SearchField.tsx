// The search field (DESIGN.md 9): a filled field with a 16 px icon, a placeholder that names what it searches, a "/"
// shortcut shown while it is empty and not focused, and a clear button once it has text. Esc clears it; a second Esc
// leaves it.
import { useEffect, useRef } from "react";
import { Close, Search } from "./icons";
import s from "./SearchField.module.css";

interface SearchFieldProps {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder: string;
  /** A key that focuses the field from anywhere on the page, unless the user is typing in another field. */
  shortcut?: string;
  className?: string;
}

export function SearchField({ value, onChange, label, placeholder, shortcut = "/", className }: SearchFieldProps) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== shortcut || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      e.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcut]);

  return (
    <div className={className ? `${s.field} ${className}` : s.field}>
      <Search className={s.icon} />
      <input
        ref={input}
        type="search"
        className={s.input}
        aria-label={label}
        aria-keyshortcuts={shortcut}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          if (value) {
            e.preventDefault();
            onChange("");
          } else input.current?.blur();
        }}
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
      />
      {value ? (
        <button
          type="button"
          className={s.clear}
          aria-label="Clear search"
          onClick={() => {
            onChange("");
            input.current?.focus();
          }}
        >
          <Close />
        </button>
      ) : (
        <kbd className={s.kbd} aria-hidden="true">
          {shortcut}
        </kbd>
      )}
    </div>
  );
}
