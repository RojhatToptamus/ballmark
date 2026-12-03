import { Menu, MenuContent, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/Menu";
import { Monitor, Moon, Sun } from "../ui/icons";
import { type ThemePreference, useTheme } from "./theme";
import s from "./AppShell.module.css";

const icons = { system: Monitor, light: Sun, dark: Moon };
const names = { system: "System", light: "Light", dark: "Dark" };

export function ThemeMenu() {
  const { preference, setPreference } = useTheme();
  const Icon = icons[preference];
  return (
    <Menu>
      <MenuTrigger asChild>
        <button type="button" className={s.iconButton} aria-label={`Theme: ${names[preference]}`}>
          <Icon />
        </button>
      </MenuTrigger>
      <MenuContent>
        <MenuLabel>Theme</MenuLabel>
        <MenuRadioGroup value={preference} onValueChange={(v) => setPreference(v as ThemePreference)}>
          <MenuRadioItem value="system">System</MenuRadioItem>
          <MenuRadioItem value="light">Light</MenuRadioItem>
          <MenuRadioItem value="dark">Dark</MenuRadioItem>
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}
