# Session Tracker

[한국어 안내](README.ko.md) · [Privacy & permissions](PRIVACY.md) · [Release notes](CHANGELOG.md) · [License](LICENSE)

Track agent sessions across workspaces from the Orca sidebar. See which tasks need a reply and which are still running while you chat with an agent.

![Orca with projects on the left, a conversation about payment retries in the center and the matching task under Review in the right sidebar](assets/sidebar.png)

## Start in a minute

1. In Orca **Settings → Plugins**, find **Session Tracker** in the community catalog. You can also choose **Add plugin** and enter `https://github.com/OutisHell/Session-Tracker.git`. Review the access request before enabling it.
2. Open **Session Tracker** from the sidebar. Choose a language to preview the instructions, then save or close the introduction. The board starts in manual mode. The optional Codex integration is off.
3. Press **+**, choose a project, worktree and session, and give it a goal. To see the full board in an editor tab, use **Open Session Tracker** in the new file menu and save a `.sessionboard` file.

Requires **Orca desktop 1.4.300 or newer**. The board runs in a trusted Node worker with your account's access. It uses the Orca CLI on that host. Manual tracking works without an AI account. The optional skill needs a current Node.js runtime on PATH. AI tools need a signed-in Codex CLI or a supported active session. Tested on Windows. Native folder browsing currently requires Windows. On other systems enter the full folder path.

## Working with cards

- **Review** includes finished replies, requests for approval, failures and disconnected sessions. **Active** includes detected child or background work. Detection depends on available session metadata.
- **On hold** sets a task aside. **Done** records your decision that the work is complete. An agent ending its reply does not complete your task. New activity can reopen it.
- Choose Kanban or list, then toggle compact mode independently. On a narrow sidebar, switch lanes with the tabs. Collapse groups in the list.
- Drag a card onto another to group related work. Drag a child back to the detach area to separate it. Pin important tasks and keep personal and work projects in different profiles.
- **Remove from board** stops tracking and archives the card, including its reports. The original Orca session continues. Unselected children become independent cards. Use the sparkles button to browse the archive, restore a card, or confirm permanent deletion.
- If Orca is unavailable, use **Refresh** in the warning to retry without losing the last visible cards.
- Open a sleeping local terminal from its card. The board opens the workspace and looks for the same session again. A folder icon on a disconnected card opens its last verified local workspace when available. Only a connected local terminal can be interrupted, after confirmation.
- Enable paired servers individually in Board settings. A cloud marks a remote card. Local chats and paired remote cards open at the workspace level via Orca's public Host API.

![A chat about product search alongside three related sessions in the compact sidebar](assets/compact.png)

## Optional Codex tools

Open **Session Tracker settings → Codex setup**. The status checks look for executables, not account credentials. A fresh Codex session may be needed after a change.

- **Install $task-tracker** copies the bundled skill to `~/.codex/skills/task-tracker`. The board will not replace an existing skill. Use the skill in an Orca session to register a task or group related sessions.
- **AI task titles** can add a marked rule to `~/.codex/AGENTS.md`. It asks Codex to supply a short goal at the start of each distinct local Orca task. Use title-only registration in Board settings if you prefer automatic tracking without the skill.
- **Completion reports** send a request to the selected session when you mark a task done. On a later completion, the request asks for changes since the previous report. Local reports need the skill. Remote reports use a reply from the paired session.
- **Work history** lets you filter by profile, project, task and period. Local counts are free of model calls. Request a summary or ask a question to run Codex on selected journal entries. Follow-up questions can reference the preceding exchange. Open sources to inspect the original events.

AI actions may use your subscription or account quota. Review the [data flow and access details](PRIVACY.md) before turning them on.

![Two completion reports for one task](assets/history.png)

## Setup, removal and upgrades

If a managed file has changed, automatic removal stops to protect your edits. Review the marked block and the skill manually. If `CODEX_HOME` points elsewhere or the folder uses symbolic links, the setup assistant cannot safely install there. For a manual installation, copy `skill/task-tracker` to your Codex skills folder only if the destination is unused. Use the scripts in that folder for manual registration. The built-in completion prompt and automatic rule expect the default `~/.codex` path.

Before uninstalling or replacing the managed skill, choose **Codex setup → Remove integration**. This removes the files installed by the assistant and its marked instruction, and turns off registration and automatic reports. Then uninstall in Orca. Files installed manually and saved task history are independent of the plugin. If Orca has already removed the plugin, reinstall it to use this cleanup or inspect those paths manually. To update a managed copy of the skill, remove it, install it again and reselect your options.

Run only one copy of Session Tracker on a host. The development folder and the published plugin use different Orca storage identities but share a task folder by default. Back up your data and unload the development copy before switching. Profiles, pins and settings may need to be recreated.

## Development

The repository root is both the source tree and the installable plugin. See [Development and release checks](CONTRIBUTING.md) for the offline preview, browser tests and tagged archives.

From this repository's root, run `orca plugin validate .`, `orca plugin check .` and `orca plugin test .`. To try a local copy use `orca plugin dev load .` and review Orca's permission prompt. Unload it with `orca plugin dev unload .`. No build step or dependency download is required for the plugin. See [Orca's author guide](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-authoring.md).

The interface supports English, Korean, Japanese, Simplified Chinese, Spanish, Brazilian Portuguese, Russian and Arabic. Screenshots use fictional projects, tasks and conversations. Session Tracker is an independent community plugin.

## Credits

Released under the [MIT License](LICENSE). Icons use [Lucide](vendor/lucide-LICENSE.txt) and [Simple Icons](vendor/simple-icons-LICENSE.md). See the [brand disclaimer](vendor/simple-icons-DISCLAIMER.md).
