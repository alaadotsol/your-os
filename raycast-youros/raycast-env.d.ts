/// <reference types="@raycast/api">

/* 🚧 🚧 🚧
 * This file is auto-generated from the extension's manifest.
 * Do not modify manually. Instead, update the `package.json` file.
 * 🚧 🚧 🚧 */

/* eslint-disable @typescript-eslint/ban-types */

type ExtensionPreferences = {
  /** YourOS Agent API Key - Bearer key from YourOS -> Security -> Agent API Key. */
  "apiKey": string,
  /** YourOS Local API URL - Loopback YourOS server URL (default http://127.0.0.1:4310). */
  "baseUrl": string,
  /** YourOS Web URL - Browser URL used when opening saved clips in YourOS. */
  "webUrl": string
}

/** Preferences accessible in all the extension's commands */
declare type Preferences = ExtensionPreferences

declare namespace Preferences {
  /** Preferences accessible in the `save-clip` command */
  export type SaveClip = ExtensionPreferences & {}
  /** Preferences accessible in the `search-clips` command */
  export type SearchClips = ExtensionPreferences & {}
}

declare namespace Arguments {
  /** Arguments passed to the `save-clip` command */
  export type SaveClip = {}
  /** Arguments passed to the `search-clips` command */
  export type SearchClips = {}
}

