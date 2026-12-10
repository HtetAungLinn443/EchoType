export const DEFAULT_SHORTCUT = "CommandOrControl+Shift+Space";

export const SHORTCUT_PRESETS = [
  { label: "Ctrl+Shift+Space", value: "CommandOrControl+Shift+Space" },
  { label: "Ctrl+Alt+Space", value: "CommandOrControl+Alt+Space" },
  { label: "Alt+Space", value: "Alt+Space" },
  { label: "F9", value: "F9" },
];

export function formatShortcutParts(accelerator: string): string[] {
  return (accelerator || DEFAULT_SHORTCUT)
    .replace(/CommandOrControl/g, "Ctrl")
    .split("+")
    .filter(Boolean);
}

export function keyEventToAccelerator(event: KeyboardEvent): string | null {
  const modifiers: string[] = [];
  if (event.ctrlKey || event.metaKey) modifiers.push("CommandOrControl");
  if (event.altKey) modifiers.push("Alt");
  if (event.shiftKey) modifiers.push("Shift");

  const code = event.code || "";
  const key = event.key || "";

  if (["Control", "Shift", "Alt", "Meta"].includes(key)) return null;

  let mainKey = "";
  if (code === "Space" || key === " ") {
    mainKey = "Space";
  } else if (/^F([1-9]|1[0-2])$/.test(key)) {
    mainKey = key;
  } else if (/^Key([A-Z])$/.test(code)) {
    mainKey = code.slice(3);
  } else if (/^Digit([0-9])$/.test(code)) {
    mainKey = code.slice(5);
  } else if (
    ["Tab", "Enter", "Backspace", "Delete", "Insert", "Home", "End", "PageUp", "PageDown"].includes(key)
  ) {
    mainKey = key;
  } else if (key.startsWith("Arrow")) {
    mainKey = key.replace("Arrow", "");
  } else if (key.length === 1 && /^[a-zA-Z0-9]$/.test(key)) {
    mainKey = key.toUpperCase();
  } else {
    return null;
  }

  const isFunctionKey = /^F([1-9]|1[0-2])$/.test(mainKey);
  if (!isFunctionKey && modifiers.length === 0) return null;

  return [...modifiers, mainKey].join("+");
}
