# Privacy, access and data flow

Session Tracker runs on your Orca host. It has no telemetry, analytics endpoint or developer-operated account service. It runs a trusted Node worker with your operating system account's privileges. The capabilities below describe the Orca APIs requested. They do not sandbox Node code.

## What stays on the host

- The default task directory is `~/.orca-task-tracker/tasks`. Per-session JSON files hold identifiers, a short task title, project, workspace, agent and registration data. Journals hold assignment and status timestamps, completion reports and optional archive notes. Archives retain card metadata for restoration. Settings, relationships and identifiers used to prevent unwanted re-registration are stored in state files.
- `~/.orca-task-tracker/storage.state` records the selected task directory and migration info. The board copies and verifies data when switching folders. A previous folder or backup can still contain old records. Storage is ordinary local files, not encrypted by the plugin. Choose a private folder.
- Orca's own plugin storage holds settings, profiles, selected remote sources, pins and view preferences. It remembers hashed project and local worktree identifiers for tracked cards so a disconnected card can retain its profile and open its last known workspace. Profiles filter what is displayed and searched. They do not isolate files or provide access control.
- To associate work with a session, the worker reads Orca CLI output, session metadata and relevant local agent activity records. On Windows it may use PowerShell to verify a specific background process. It does not save full session transcripts or terminal output to its journal. Titles, summaries and notes may still contain sensitive information. Review what you register.
- The optional setup assistant checks executable paths and inspects the default Codex integration for conflicts. It writes the bundled skill and/or a marked block in `~/.codex/AGENTS.md` only when requested. It will not replace a pre-existing skill. Use **Remove integration** before uninstalling. It verifies managed files against their installation receipt before removal.

## When information can leave the host

- Remote tracking queries Orca servers you select through the existing Orca connection. Navigation uses Orca's public Host API (`workspace.open`) and public CLI (`orca terminal switch`), without connecting to Orca's private runtime IPC socket.
- AI-assisted registration can send selected titles and up to two recent user requests per session, up to 400 characters each, to your Codex CLI. The optional automatic registration rule runs in an existing agent session and supplies a short goal. Manual registration and automatic title-only registration do not start an inference job.
- Completion reports, when enabled, send a request to the selected agent session, including on a selected remote server. That session uses its existing context. Local sessions use the helper skill to retrieve the current task and previous summary. Remote sessions respond with a request-specific marker. The board saves the resulting summary.
- Work history AI and archive drafts use an ephemeral, read-only Codex CLI invocation. They send selected metadata, aggregate counts, and up to 60 journal entries within an approximately 28 KB evidence budget. Questions can include a bounded portion of the previous question and answer. The history view does not store this exchange in the task journal. Choosing to save an archive draft stores the selected text.
- These features use your own services and may consume your quota. Provider data handling and retention depend on your account and provider. Filtering common secret patterns is not a guarantee. Do not submit sensitive data.

## Requested Orca capabilities

| Capability | Use |
| --- | --- |
| `agent:read` | Find sessions, obtain status and read limited context for selected features. |
| `workspace:read` | Find projects, worktrees, terminal metadata and local project icons. |
| `workspace:write` | Navigate to a selected local or paired workspace in Orca. |
| `terminal:send` | Interrupt a confirmed local terminal job and deliver supported completion requests. This is a broad permission that can also permit command execution. |
| `storage:own` | Store view preferences, setup state, project mappings and remote choices. |
| `settings:own` | Read and update the plugin's settings. |

## Deleting data

Removing a card archives it. Permanent deletion, available only from the archive with confirmation, deletes that session's journal and archive in the active task folder. It leaves a suppression ID to prevent automatic re-registration. It does not delete an Orca conversation, a backup, a previous storage folder, or data kept by your provider. Uninstalling the plugin does not erase the task folder, the global skill or global instructions. To clear local files completely, first stop using the plugin and its integration, check the configured folder and any previous copies, and remove only the data you intend to discard.
