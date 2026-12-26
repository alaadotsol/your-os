import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Clipboard, getSelectedText } from "@raycast/api";

const execFileAsync = promisify(execFile);

export interface ActivePageInfo {
  url: string;
  title: string;
  sourceApp: string;
  selectedText: string;
}

type BrowserSpec = {
  appName: string;
  label: string;
  script: string;
};

const CHROMIUM_LIKE_SCRIPT = (appName: string) => `
if application "${appName}" is running then
  tell application "${appName}"
    if (count of windows) > 0 then
      set u to URL of active tab of front window
      set t to title of active tab of front window
      return t & " ||| " & u
    end if
  end tell
end if
return ""
`;

const SAFARI_SCRIPT = `
if application "Safari" is running then
  tell application "Safari"
    if (count of windows) > 0 then
      set u to URL of current tab of front window
      set t to name of current tab of front window
      return t & " ||| " & u
    end if
  end tell
end if
return ""
`;

const SUPPORTED_BROWSERS: BrowserSpec[] = [
  { appName: "Dia", label: "Dia", script: CHROMIUM_LIKE_SCRIPT("Dia") },
  { appName: "Brave Browser", label: "Brave", script: CHROMIUM_LIKE_SCRIPT("Brave Browser") },
  { appName: "Safari", label: "Safari", script: SAFARI_SCRIPT },
  { appName: "Arc", label: "Arc", script: CHROMIUM_LIKE_SCRIPT("Arc") },
  { appName: "Google Chrome", label: "Chrome", script: CHROMIUM_LIKE_SCRIPT("Google Chrome") },
  { appName: "Vivaldi", label: "Vivaldi", script: CHROMIUM_LIKE_SCRIPT("Vivaldi") },
  { appName: "Microsoft Edge", label: "Edge", script: CHROMIUM_LIKE_SCRIPT("Microsoft Edge") },
];

async function runAppleScript(script: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync("/usr/bin/osascript", ["-e", script], {
      timeout: 2500,
    });
    return (stdout || "").trim();
  } catch {
    return "";
  }
}

async function getFrontmostAppName(): Promise<string> {
  return runAppleScript(
    'tell application "System Events" to get name of first application process whose frontmost is true'
  );
}

function isHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function parseTabOutput(raw: string): { title: string; url: string } | null {
  if (!raw || !raw.includes(" ||| ")) return null;
  const idx = raw.lastIndexOf(" ||| ");
  const title = raw.slice(0, idx).trim();
  const url = raw.slice(idx + 5).trim();
  if (!isHttpUrl(url)) return null;
  return { title, url };
}

export async function detectClipboardUrl(): Promise<string> {
  try {
    const text = (await Clipboard.readText())?.trim() || "";
    return isHttpUrl(text) ? text : "";
  } catch {
    return "";
  }
}

async function readSelectionSafe(): Promise<string> {
  try {
    const text = (await getSelectedText())?.trim() || "";
    if (text.length > 2500) return text.slice(0, 2500);
    return text;
  } catch {
    return "";
  }
}

/**
 * Reads the active tab URL + title from the frontmost browser (prioritizing Dia, then Brave, Safari, Arc, Chrome),
 * falling back to clipboard URL if no supported browser has an open HTTP(S) tab.
 */
export async function detectActivePage(): Promise<ActivePageInfo> {
  const [frontmost, selectedText] = await Promise.all([getFrontmostAppName(), readSelectionSafe()]);

  // Check frontmost browser first so multi-browser users always clip the window they were just looking at
  const ordered = [...SUPPORTED_BROWSERS].sort((a, b) => {
    const aMatch = a.appName.toLowerCase() === frontmost.toLowerCase() ? 0 : 1;
    const bMatch = b.appName.toLowerCase() === frontmost.toLowerCase() ? 0 : 1;
    return aMatch - bMatch;
  });

  for (const browser of ordered) {
    const raw = await runAppleScript(browser.script);
    const parsed = parseTabOutput(raw);
    if (parsed) {
      return {
        url: parsed.url,
        title: parsed.title,
        sourceApp: browser.label,
        selectedText,
      };
    }
  }

  const clipUrl = await detectClipboardUrl();
  if (clipUrl) {
    return {
      url: clipUrl,
      title: "",
      sourceApp: "Clipboard",
      selectedText,
    };
  }

  return {
    url: "",
    title: "",
    sourceApp: "",
    selectedText,
  };
}
