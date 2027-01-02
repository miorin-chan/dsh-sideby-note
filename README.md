# Sideby Note · 边记部

[简体中文](README.zh.md)

> **Personal fork notice:** Personal adaptation by [LighghtEeloo](https://github.com/LighghtEeloo) of [dsh-aside-note](https://github.com/Rayle8/dsh-aside-note) by [Rayle8](https://github.com/Rayle8). Main differences:
>
> - Display name is **Sideby Note** (边记部); the npm package is `@miorin/dsh-sideby-note` and the plugin ID is `dsh-sideby-note`.
> - **Analytics removed:** no Tencent Cloud RUM SDK, reporting code, or analytics setting is included.
> - Uses `dsh.sideby-note` keys for browser data. Upgrade during the two-release transition to import older notes and settings.

Sideby Note is a lightweight workspace notes panel for DeepSeek Harness (DSH).
Jot down follow-ups and attachments (up to 10 files, 25 MiB each) beside the conversation,
filter by **Workspace** or **Global**, and click **Insert** to append a note to the active chat draft and archive it.

## Screenshots

English docs show the English interface; [README.zh.md](README.zh.md) shows the Chinese interface.

**Notes panel**

<picture> <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/main-en-dark.png"> <img
width="496" alt="Sideby Note panel with open and archived notes" src="docs/assets/screenshots/main-en-light.png">
</picture>

**Top-right button**

<picture> <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/entry-en-dark.png"> <img
width="35" alt="Sideby Note button with the open count" src="docs/assets/screenshots/entry-en-light.png"> </picture>

## Install and use

Install `@miorin/dsh-sideby-note` in **Plugins**.
For a source checkout, run `pnpm install --frozen-lockfile` in this directory and select it in **Plugins → Add plugin**.
The bundle appears as **Sideby Note**; disable it in **Plugins** to unload it.

Open **Sideby Note** from the top-left Global panels navigation in the sidebar,
or press `Mod+E` (`Mod+Alt+E` in macOS and Windows browsers) to open the floating window
over the current conversation, type a note, and press `Enter` to save.
The top-right conversation header button is hidden at rest by default;
on the plugin's detail page you can toggle its visibility and choose the **Floating window position** (**Top right**
by default — revealing the top-right entry button while the floating window is open even when hidden at rest —
or **Centered** in the main area).

**Filter notes** with the scope pill and arrow at the top of either panel to view **Global**,
any workspace, or **Unassigned** (with open counts).
Changing the list filter never moves an existing draft or saved note.
At the bottom-left of the note editor, click the fixed-position link button repeatedly
to cycle between **Workspace only**, **Linked to session**, and **Unassigned** without moving the cursor:
**Workspace only** pairs with a workspace dropdown (defaulting to the contextual current workspace),
**Linked to session** locks to the session's workspace and shows the session before the workspace
with no dropdown, and **Unassigned** shows a static label with no dropdown.
Manual notes default to the workspace only (no session link), while summaries link to the source chat.

**Want to save a note straight from the chat input?** Type `/sideby-note` at the start
of the input (or select it from the slash menu / press `Space`), type your text,
and press `Enter`, as in `/sideby-note Check order exports tomorrow`.
This saves “Check order exports tomorrow” in **Open** without sending it to the model.
This works for plain text of any length. If saving fails, your text stays in the input.
`Esc` closes the menu and keeps everything you typed.

**To summarize the conversation**, wait until the chat is idle after a completed exchange,
then click **Summarize to Sideby Note** below the latest reply, or run `/summarize-note`.
The model saves a short title in **Open** to help you pick up the main thread of the conversation later.
The prompt follows the DSH interface language.
The title uses the language you used most in the chat.
To change how one note is written, add a request after the command,
for example `/summarize-note include the conclusion and next steps`.
The button always uses the default style and leaves the text in your input alone.
If the write fails, your request stays in the input.
Click the button or run the same command before restarting DSH to retry saving the original summary.

Both the floating window and the global view put the primary action at the start of each open row:
**Insert** appends the note and attachments to the chat draft and archives it (opening the linked chat
or a new chat in the chosen workspace from the global view).
In the floating window, a note linked to another active chat shows a jump button so you can switch there directly.
If a note is linked to an archived chat, the primary action starts a new chat
with a native session-reference chip plus the note.
Labels below a note only navigate or filter: clicking another workspace name filters the list,
and clicking a session name only opens that chat.

Enable **View archived chats** and click a session name with an eye icon to read the archived chat.
This works for open and archived notes in both the floating window and the global view.
The chat stays archived and the note and draft stay unchanged.
If the viewer is disabled or you lack access, the session is marked as archived without a link.

In a blank chat, choose a workspace or leave the note unlinked.
Links to blank or missing sessions show their status and are disabled.
Notes from removed workspaces stay in **Global**; use the row's link menu to move them directly to another workspace.

Hovering a note shows the link menu (showing the current link state), **Rewind** (edit again),
and **Copy and archive** (**Archive** for attachment-only notes; **Unarchive** on archived notes) at the row's end.
If a text note is archived but copying fails, click **Copy again** below the note input to copy the archived text.
Notes persist in the host file `~/.dsh/storages/sideby_note.json` (with browser fallback), while unsent drafts,
header button visibility, and panel size stay in the current browser.

During the first two releases after 0.1.12, open Sideby Note in each browser you used.
On first use it imports the previous host store (`aside_note.json`) into an empty store
and reads missing browser data from `dsh.aside-note` keys.
New data takes precedence. The old copies stay in place and do not receive future edits.

Enable DSH's **Voice input** bundle to add a microphone to the note composer: record,
stop, and review the transcript before pressing `Enter` to save.
When the recognizer is not ready, the panel links to setup instead of downloading models or uploading audio on its own.

With **Dictation refinement** enabled, refine the transcript automatically or click the sparkle beside the microphone.
Selecting text in the composer offers the same button, and only the selection is sent.
After a manual refinement, the composer shows the edits in place.
Click one to switch only those words, use the curved arrow for the whole passage, or press the check button to finish.
The comparison button beside the microphone brings the edits back and names the model.
You can keep typing around a passage that can still be located.
Editing the passage itself, switching chats or starting a new recording ends the previous action.

**Draft glossary** uses terms from the note's destination workspace.
You can check typed or pasted text without a microphone.
In either panel, click the suggestion count to review changes in the note input.
Only the changes you apply update the draft. Press `Esc` to leave review and keep the panel open.
Back in the input, press `Enter` to save the note.

**Notes can be as long as you need.** When one runs past about 560 Latin letters
or 280 Chinese characters, Sideby Note first tells you it is a bit long.
Press `Enter` again without editing to save it in full.
`/sideby-note` and `/summarize-note` ask the same way, the latter past about 1,000 letters or 500 Chinese characters.
Long notes start folded in the list.
Click the wide arrow below the text to read the rest.

[Project documentation](docs/README.md) · [Product design](DESIGN.md) · [Changelog](CHANGELOG.md)
· [MIT License](LICENSE)
