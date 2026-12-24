# Release notes

## Unreleased

- Fixed intermittent workspace navigation during a refresh and when opening disconnected cards. Session Tracker now recognizes both workspace IDs returned by Orca.
- A blue notice confirms when the workspace opens but a different session tab may be active. Failed jumps show a red error with a warning icon.

## 0.1.3

- Added a Refresh button to connection warnings so the last visible cards stay on screen while you retry.
- Session Tracker retries once if Orca cannot open a workspace on the first attempt. For sleeping local terminals, it looks for the same session again after the workspace wakes.
- A folder button on disconnected cards opens the last verified local workspace when it is still available.
- Updated the gallery to show the full Orca window with example AI conversations and their matching tasks in the right sidebar.

## 0.1.2

- Fixed an empty project picker when a local or remote session had no model or reasoning effort information. Manual registration, bulk registration and grouping now keep the rest of the list available.
- Added regression tests for mixed local and remote sessions, the project → worktree → session picker, and switching from manual to automatic registration.

New installations still start in manual mode. To track new sessions automatically, open **Session Tracker settings** and choose a registration mode. Use bulk registration for sessions already open when you enable it.

## 0.1.1

Compliance update for the Orca community plugin directory.

- Removed `vendor/desktop.cjs` and all private Orca runtime IPC calls (`session.tabs.activate`, `agentSession.cancel`, `terminal.reveal`, `sidebarInputs.repoIcons`) along with the `directChat` setting.
- Local chat navigation and paired remote workspace navigation now use Orca's public Host API (`workspace.list` and `workspace.open`) only. Local terminal navigation (`orca terminal switch`) and local terminal interruption (`orca terminal send --interrupt`) continue to use the public Orca CLI.
- Project icons now read strictly from public `orca repo list` metadata (local uploads, emoji, letters and bundled Lucide icons).

## 0.1.0

First public package of Session Tracker.

- Track local sessions and selected paired Orca servers in Kanban or list view. Toggle compact mode separately.
- Group sessions, pin work, switch project profiles and move tasks between review, active, on hold and done.
- Review timestamped events, save completion reports and restore archived tasks. Ask questions about selected journal entries with source links.
- Start in manual mode. Set up Codex and optional global instructions from the board, and remove managed files before uninstalling.
- Choose from eight interface languages. The community package opens in English.

### Known limits

- Windows is the tested host. Native folder selection is Windows-only. Local chat control, project thumbnails and some remote navigation use Orca desktop internals.
- Background work may not be visible when the underlying agent exposes no activity. A response ending is distinct from a user marking the task done.
- AI features depend on the user's own tools and account. The helper expects the default Codex home. Installing the plugin does not install any global helper until you choose it.
- Do not run local development and community copies simultaneously against the same task folder.
