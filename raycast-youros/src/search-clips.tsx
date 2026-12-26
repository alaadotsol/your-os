import { useCallback, useEffect, useState } from "react";
import {
  Action,
  ActionPanel,
  Color,
  Icon,
  List,
  openExtensionPreferences,
  showToast,
  Toast,
} from "@raycast/api";
import { YourOsApiError, BrainClipItem, fetchBrainClips, getApiConfig } from "./api";

function getHost(url?: string): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function buildDetailMarkdown(item: BrainClipItem): string {
  const parts: string[] = [`# ${item.title}`];

  if (item.source_url) {
    parts.push(`[${getHost(item.source_url) || item.source_url}](${item.source_url})`);
  }

  if (item.user_note) {
    parts.push(`## Your Note\n\n> ${item.user_note.replace(/\n/g, "\n> ")}`);
  }

  if (item.summary) {
    parts.push(`## Summary\n\n${item.summary}`);
  }

  if (item.content) {
    const excerpt = item.content.length > 1600 ? `${item.content.slice(0, 1600).trim()}...` : item.content;
    parts.push(`## Excerpt\n\n${excerpt}`);
  }

  return parts.join("\n\n");
}

export default function SearchClipsCommand() {
  const [searchText, setSearchText] = useState("");
  const [items, setItems] = useState<BrainClipItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const { webUrl } = getApiConfig();

  const load = useCallback(async (q: string) => {
    setIsLoading(true);
    setErrorMsg("");
    try {
      const rows = await fetchBrainClips(q, 60);
      setItems(rows);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not load Brain clips";
      setErrorMsg(msg);
      const isAuth = err instanceof YourOsApiError && err.status === 401;
      await showToast({
        style: Toast.Style.Failure,
        title: isAuth ? "YourOS API Key Required" : "Failed to load Brain",
        message: msg,
        primaryAction: isAuth
          ? {
              title: "Open Preferences",
              onAction: () => {
                void openExtensionPreferences();
              },
            }
          : undefined,
      });
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load(searchText);
    }, 120);
    return () => clearTimeout(timer);
  }, [searchText, load]);

  return (
    <List
      isLoading={isLoading}
      isShowingDetail
      searchText={searchText}
      onSearchTextChange={setSearchText}
      searchBarPlaceholder="Search saved clips, notes, tags..."
      throttle
    >
      {errorMsg && items.length === 0 ? (
        <List.EmptyView
          icon={Icon.ExclamationMark}
          title="Could not connect to YourOS"
          description={errorMsg}
          actions={
            <ActionPanel>
              <Action title="Retry" icon={Icon.ArrowClockwise} onAction={() => void load(searchText)} />
              <Action
                title="Open Extension Preferences"
                icon={Icon.Gear}
                onAction={() => void openExtensionPreferences()}
              />
            </ActionPanel>
          }
        />
      ) : (
        items.map((item) => {
          const host = getHost(item.source_url);
          return (
            <List.Item
              key={item.id}
              title={item.title}
              subtitle={host || undefined}
              icon={
                item.entry_type === "clip"
                  ? { source: Icon.Globe, tintColor: Color.Purple }
                  : item.entry_type === "recording"
                    ? { source: Icon.Microphone, tintColor: Color.Purple }
                    : Icon.Document
              }
              accessories={[
                ...(item.pinned ? [{ icon: { source: Icon.Pin, tintColor: Color.Purple } }] : []),
                { text: item.recorded_at.slice(0, 10) },
              ]}
              detail={
                <List.Item.Detail
                  markdown={buildDetailMarkdown(item)}
                  metadata={
                    <List.Item.Detail.Metadata>
                      <List.Item.Detail.Metadata.Label title="Type" text={item.entry_type} />
                      <List.Item.Detail.Metadata.Label title="Source" text={item.source} />
                      <List.Item.Detail.Metadata.Label title="Saved" text={item.recorded_at.slice(0, 10)} />
                      {item.source_url && (
                        <List.Item.Detail.Metadata.Link
                          title="Link"
                          target={item.source_url}
                          text={host || item.source_url}
                        />
                      )}
                      {item.tags.length > 0 && (
                        <List.Item.Detail.Metadata.TagList title="Tags">
                          {item.tags.map((tag) => (
                            <List.Item.Detail.Metadata.TagList.Item key={tag} text={`#${tag}`} color={Color.Purple} />
                          ))}
                        </List.Item.Detail.Metadata.TagList>
                      )}
                    </List.Item.Detail.Metadata>
                  }
                />
              }
              actions={
                <ActionPanel>
                  {item.source_url && <Action.OpenInBrowser title="Open Article in Browser" url={item.source_url} />}
                  <Action.OpenInBrowser title="Open in YourOS" url={`${webUrl}/`} icon={Icon.AppWindow} />
                  {item.user_note && (
                    <Action.CopyToClipboard
                      title="Copy Your Note"
                      content={item.user_note}
                      shortcut={{ modifiers: ["cmd"], key: "c" }}
                    />
                  )}
                  {item.source_url && (
                    <Action.CopyToClipboard
                      title="Copy URL"
                      content={item.source_url}
                      shortcut={{ modifiers: ["cmd", "shift"], key: "c" }}
                    />
                  )}
                  <Action
                    title="Refresh"
                    icon={Icon.ArrowClockwise}
                    shortcut={{ modifiers: ["cmd"], key: "r" }}
                    onAction={() => void load(searchText)}
                  />
                  <Action
                    title="Open Extension Preferences"
                    icon={Icon.Gear}
                    onAction={() => void openExtensionPreferences()}
                  />
                </ActionPanel>
              }
            />
          );
        })
      )}
    </List>
  );
}
