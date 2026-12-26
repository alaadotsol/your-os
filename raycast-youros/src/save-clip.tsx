import { useEffect, useState } from "react";
import {
  Action,
  ActionPanel,
  Form,
  Icon,
  openExtensionPreferences,
  popToRoot,
  showHUD,
  showToast,
  Toast,
} from "@raycast/api";
import { YourOsApiError, saveBrainClip } from "./api";
import { detectActivePage, detectClipboardUrl } from "./browser";

const QUICK_TAGS = [
  "engineering",
  "work",
  "ai",
  "infra",
  "finance",
  "tax",
  "health",
  "travel",
  "reading",
  "tools",
  "ideas",
];

function parseExtraTags(raw: string): string[] {
  return raw
    .split(/[,\s]+/)
    .map((t) => t.replace(/^#/, "").trim().toLowerCase())
    .filter(Boolean);
}

export default function SaveClipCommand() {
  const [isLoading, setIsLoading] = useState(true);
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [extraTags, setExtraTags] = useState("");
  const [pinned, setPinned] = useState(false);
  const [analyzeNow, setAnalyzeNow] = useState(false);
  const [sourceApp, setSourceApp] = useState("");
  const [selectedText, setSelectedText] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadCurrentPage = async () => {
    setIsLoading(true);
    try {
      const page = await detectActivePage();
      setUrl(page.url);
      setTitle(page.title);
      setSourceApp(page.sourceApp);
      setSelectedText(page.selectedText);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadCurrentPage();
  }, []);

  const handleUseClipboard = async () => {
    const clipUrl = await detectClipboardUrl();
    if (!clipUrl) {
      await showToast({
        style: Toast.Style.Failure,
        title: "No URL in clipboard",
        message: "Copy an http(s) link first, then try again.",
      });
      return;
    }
    setUrl(clipUrl);
    setTitle("");
    setSourceApp("Clipboard");
    await showToast({ style: Toast.Style.Success, title: "Loaded clipboard URL" });
  };

  const submitClip = async (forceAnalyze?: boolean) => {
    if (submitting) return;
    const cleanUrl = url.trim();
    const cleanTitle = title.trim();
    const cleanNote = note.trim();

    if (!cleanUrl && !cleanTitle && !cleanNote) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Nothing to save yet",
        message: "Add a URL, title, or note before saving.",
      });
      return;
    }

    const mergedTags = Array.from(new Set([...selectedTags, ...parseExtraTags(extraTags)]));
    const shouldAnalyze = forceAnalyze ?? analyzeNow;

    setSubmitting(true);
    const toast = await showToast({
      style: Toast.Style.Animated,
      title: shouldAnalyze ? "Saving & launching AI brief..." : "Saving to YourOS Brain...",
    });

    try {
      const res = await saveBrainClip({
        url: cleanUrl || undefined,
        title: cleanTitle || undefined,
        note: cleanNote || undefined,
        tags: mergedTags,
        selected_text: selectedText || undefined,
        pinned,
        analyze_now: shouldAnalyze,
        source: "raycast",
      });

      const hudMsg = res.updated
        ? shouldAnalyze
          ? "Updated clip in YourOS + AI running"
          : "Updated clip in YourOS Brain"
        : shouldAnalyze
          ? "Saved to YourOS Brain + AI running"
          : "Saved to YourOS Brain";

      toast.hide();
      await showHUD(hudMsg);
      await popToRoot({ clearSearchBar: true });
    } catch (err) {
      const isAuthError = err instanceof YourOsApiError && err.status === 401;
      toast.style = Toast.Style.Failure;
      toast.title = isAuthError ? "YourOS API Key Required" : "Could not save clip";
      toast.message = err instanceof Error ? err.message : "Unknown error";
      if (isAuthError) {
        toast.primaryAction = {
          title: "Open Preferences",
          onAction: () => {
            void openExtensionPreferences();
          },
        };
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Form
      isLoading={isLoading || submitting}
      navigationTitle={sourceApp ? `Save to YourOS Brain (${sourceApp})` : "Save to YourOS Brain"}
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="Save to YourOS Brain"
            icon={Icon.Bookmark}
            onSubmit={() => void submitClip()}
          />
          <Action
            title="Save & Run AI Analysis"
            icon={Icon.Stars}
            shortcut={{ modifiers: ["cmd", "shift"], key: "return" }}
            onAction={() => void submitClip(true)}
          />
          <Action
            title="Refresh Active Browser Tab"
            icon={Icon.ArrowClockwise}
            shortcut={{ modifiers: ["cmd"], key: "r" }}
            onAction={() => void loadCurrentPage()}
          />
          <Action
            title="Use Clipboard URL"
            icon={Icon.Clipboard}
            shortcut={{ modifiers: ["cmd", "shift"], key: "v" }}
            onAction={() => void handleUseClipboard()}
          />
          <Action
            title="Open Extension Preferences"
            icon={Icon.Gear}
            shortcut={{ modifiers: ["cmd", "shift"], key: "," }}
            onAction={() => void openExtensionPreferences()}
          />
        </ActionPanel>
      }
    >
      <Form.TextArea
        id="note"
        title="Your Note"
        placeholder="Why is this interesting? What do you want to remember, apply, or revisit later?"
        value={note}
        onChange={setNote}
        autoFocus
      />
      <Form.TextField
        id="url"
        title="URL"
        placeholder="https://example.com/post"
        value={url}
        onChange={setUrl}
        info={sourceApp ? `Captured from ${sourceApp}` : "Auto-detected from active browser tab or clipboard"}
      />
      <Form.TextField
        id="title"
        title="Title"
        placeholder="Optional (auto-fetched from page if blank)"
        value={title}
        onChange={setTitle}
      />
      <Form.TagPicker id="tags" title="Tags" value={selectedTags} onChange={setSelectedTags}>
        {QUICK_TAGS.map((tag) => (
          <Form.TagPicker.Item key={tag} value={tag} title={`#${tag}`} />
        ))}
      </Form.TagPicker>
      <Form.TextField
        id="extraTags"
        title="Extra Tags"
        placeholder="Comma-separated custom tags (optional)"
        value={extraTags}
        onChange={setExtraTags}
      />
      <Form.Separator />
      <Form.Checkbox id="pinned" label="Pin to top of Brain" value={pinned} onChange={setPinned} />
      <Form.Checkbox
        id="analyzeNow"
        label="Run AI takeaways & relevance brief right away"
        value={analyzeNow}
        onChange={setAnalyzeNow}
        info="All clips are automatically included in your 5-hour AI sync; check this for an immediate background brief."
      />
    </Form>
  );
}
