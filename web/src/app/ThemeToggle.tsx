import { Button } from "../ui/Button";
import { Moon, Sun } from "../ui/icons";
import { useTheme } from "./theme";

/** One button: it shows the theme it switches to. */
export function ThemeToggle() {
  const { theme, toggle } = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  return (
    <Button variant="ghost" icon aria-label={`Switch to ${next} theme`} title={`Switch to ${next} theme`} onClick={toggle}>
      {next === "dark" ? <Moon /> : <Sun />}
    </Button>
  );
}
