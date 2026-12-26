# YourOS Brain (Raycast Extension)

Save the article, blog post, or webpage you are currently reading in **Dia** (or Brave, Safari, Arc, Chrome, or clipboard) along with your personal note straight into **YourOS Private Brain**.

## What Happens When You Clip

1. **Instant capture (< 100ms):** Reads your active browser tab URL and title via macOS AppleScript, focuses the **Your Note** field, and saves directly to your local YourOS server (`POST /api/brain/clip`).
2. **Background article extraction:** YourOS fetches the page asynchronously, extracts clean article text and metadata, and updates the Brain entry in real time over SSE.
3. **OS AI Sync integration:** Every saved clip and personal note is exposed to your 5-hour AI sync (`recent_brain_clips` + `saved_web_clip` events) so YourOS surfaces tailored recommendations or follow-up actions only when genuinely relevant to your projects, stack, or life.
4. **On-demand AI brief:** Press `Cmd+Shift+Enter` (or check *Run AI takeaways & relevance brief right away*) to launch a background AI analysis immediately.

## One-Time Setup in Raycast

1. Open Raycast and run **Import Extension**.
2. Select the `raycast-youros` folder inside your cloned YourOS repository.
3. Open **Save to YourOS Brain** in Raycast and paste your **Agent API Key** from YourOS (`Security` modal -> `Agent API Key`).
4. Leave **YourOS Local API URL** at `http://127.0.0.1:4310`.
5. Optional: assign a global hotkey in Raycast Settings -> Extensions -> YourOS Brain -> **Save to YourOS Brain** (for example `Opt+Shift+S`).
