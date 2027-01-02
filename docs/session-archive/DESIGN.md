# Session archive and restore: design round

Status: **draft for review, version 0.8 (2027-01-01).** This is a design, not an
implementation. Nothing in this document adds code, changes a discovery command, or
authorizes any agent to copy, move or restore a session on any machine. Building starts
only after reviewers settle the open questions at the end.

Changes in 0.8, from the owner: subjects name the activity and keep the `local-agent`
qualifier (`local-agent-session-archiving`, `local-agent-session-restoration`); structure
relations take object nouns (section 10).

Changes in 0.7, from the owner: each part goes to the organization whose name promises it,
under one subject name (section 10); the standard becomes its own protocol repository.

Changes in 0.6: the search for a leaked secret must never put the secret into a command, a
chat or any output (section 6, removing a leaked secret).

Changes in 0.5, from the recheck of 0.4: secret removal covers every file that can hold a
pasted secret (the prompt history, sidecars, file history, plans, memory), and exclusions can
name files as well as sessions; `MACHINE.json` joins the list of files that can be replaced;
a risky write waits when the unsaved file is in the folder it is about to change.

Changes in 0.4, from three reviews: what really triggers Claude Code's cleanup, tested on
version 2.1.358 (section 11); a project's own low setting can delete other projects'
sessions; restore sets file dates to now; agent memory folders and more Claude Code files are
captured; Copilot's `.jsonl` is treated as rewritten, not appended; the Codex index is
optional and read from a copy; "ahead" is proven by hashing, not by a record prefix; separate
exit codes; partial blobs are caught; the full list of files a tool may remove; a secret is
removed from every version and kept out of new snapshots; import of existing one-off copies;
the pilot ends with a restore; restore no longer waits on delivery, which now refuses to
replace a session.

Changes in 0.3, from the owner: the archive never relies on a retention setting, because that
setting fails open (section 11); snapshots run before each launch; each run reports vanished
sessions and missing or unreadable settings files.

Changes in 0.2, from the first review: restore is blocked until delivery refuses to replace
an existing session (it does not today); create-only writes use an exclusive create and a lock
instead of check-then-rename; the two kinds of file that are replaced are named; a denied
credentials file is skipped and reported instead of stopping the run; archives are treated as
secret material, with a procedure for removing a leaked secret; Copilot's whole-file `.json`
chats are captured safely; store identity uses a random machine id; the wipe goal is reworded
from "impossible" to "recoverable"; the snapshot before risky writes has an owner.

## 1. Why

Coding-agent sessions are the working memory of an agent fleet, and today they are lost
in three ways:

1. **Retention.** Claude Code deletes local transcripts that have been inactive longer than
   its `cleanupPeriodDays` setting (30 days by default, per Claude Code's settings
   documentation; verify against each installed version). Old sessions disappear one day
   at a time and cannot be recovered later. Setting a long value does not make them safe:
   if the setting is lost (a reset, a deleted file, a missing key), Claude Code silently
   returns to the 30-day default, and one project's own settings file with a low value
   deletes sessions from every project. Section 11 has the tested details.
2. **Bad writes.** A helper agent that was installing skills ran a script whose home-folder
   path was wrong, and it overwrote a user's whole Claude configuration folder. Every
   session, skill and setting created before that day was lost. Nothing had a copy.
3. **Unspecified asks.** "Save the old sessions" is not actionable: it names no place, no
   form, no check, and no way to find or restore what was saved. Each agent that is asked
   invents its own one-off copy, and none of the discovery tools can search it afterwards.

The fleet needs one published, versioned standard for where and how session archives live
on each machine, how discovery searches them alongside live sessions, how duplicates are
recognized, and how a chat is restored. Tools then build against that standard.

## 2. What exists today

Surveyed on 2026-12-28. Paths are in this repository unless a repository is named.

| Source | What it does | Bearing on archives |
|---|---|---|
| `AS/sesh-hound` | Lists sessions started from a folder, for Claude Code (`~/.claude/projects/<slug>/*.jsonl`), Codex (`~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`, indexed in `state_5.sqlite`) and VS Code Copilot Chat (`workspaceStorage/<hash>/chatSessions/*.jsonl`). `--config-dir` adds extra Claude roots. | Reads live stores only. Already reports Codex's own `archived` flag, but cannot search a copy made elsewhere. |
| Issue #23, issue #17, issue #27 | The **tape closet** abstraction: a closet is `{root, boxScheme, tapeFormat}`; nested closets; collapsing copied or resumed duplicate UUIDs to the newest tape while keeping provenance. | The right extension point: an archive is one more kind of closet. |
| [`TRANSFER_UNIT.md`](../transfer-model/TRANSFER_UNIT.md) | One transfer = one source session in one source store at one checkpoint. "A session UUID is a suitable folder name, but store identity and checkpoint remain required: cloned stores can contain the same UUID with different futures." | The identity rule this design reuses for deduplication. |
| [`CONFIGURATION_SPACE.md`](../transfer-model/CONFIGURATION_SPACE.md), [`plan.schema.json`](../transfer-model/plan.schema.json) | Continuity intent already includes `archive` (a read-only history lens) beside exclusive continuation, fork and extended access. | Restore reuses this plan model instead of inventing another. |
| `AS/sesh-stork`, `AS/sesh-beaver` | Deliver a finished session file into a harness store and verify it opens; native Codex fork and index repair. | The restore path. Since 2026-12-28 `sesh-stork` refuses a destination that already holds a different session; both avoid archive/delete APIs that cascade. |
| `AS/sesh-bee` | Renders a Claude Code session as readable Markdown. | The read-only restore view. |
| [`OFFLINE_TRANSFER_AUDIT.md`](../../OFFLINE_TRANSFER_AUDIT.md) | Explicit storage roots must exclude host defaults; compressed `.jsonl.zst` tapes; bounded reads; a child tape can carry inherited parent metadata. | Requirements an archive reader must meet. |
| [Agents-Of/office-procedures `docs/user-folder-writes.md`](https://github.com/Agents-Of/office-procedures/blob/main/docs/user-folder-writes.md) | Chat logs and transcripts are never deleted or overwritten; copying is allowed; a recursive delete under the user home is refused; writes to harness homes are informed, backed up and read back. | The safety floor this standard must not go below. |
| [SKILL-OF/local-agent-discovery](https://github.com/SKILL-OF/local-agent-discovery) | Discovery is metadata, never contact or permission. | Archive search inherits that rule. |
| A private fleet tool repository | Computes Claude's project-folder slug and moves a session's birth folder (copy, verify count and bytes, then delete). | Slug formula reused for restore. The verify-before-remove pattern is good; restore in this standard never removes anything. |

**No fleet standard exists** for where session copies go, what form they take, or how to
find and restore them. No repository in the fleet's organizations is named for archives or
backups. Cloud-hosted sessions (web and app chats) have no local files and are outside
what these tools can read.

## 3. Terms

- **Tape:** one session file a harness writes (a Claude Code or Codex `.jsonl`, a Copilot
  chat session), plus its same-named sidecar folder where one exists.
- **Live closet:** a harness's own storage root on a machine, such as `~/.claude/projects`.
  Tools only read live closets.
- **Archive closet:** a storage root written by the archiver under this standard. It is
  append-only.
- **Store:** one live closet as seen from one machine and OS user. Two copies of the same
  folder on two machines are two stores.
- **Snapshot:** one archiver run that records what it copied from one or more stores at one
  time.
- **Lineage:** the relation between versions of a session: the same tape grown longer, a
  fork, or a divergent copy.

## 4. Goals and non-goals

Goals:

1. One archive layout per machine that any tool can read without knowing which agent made it.
2. Discovery that searches archived and live sessions in one query and shows each session once.
3. Deduplication that is exact (by content hash) and lineage-aware (by prefix), never by
   session id alone.
4. Restore that never overwrites, defaults to a read-only view, and records what it did.
5. Every choice that differs between machines or offices is a configuration point, not a
   hard-coded rule.
6. A wipe like the 2026 config-folder loss becomes recoverable: chats, skills and agents can be
   restored from a verified copy. The archive cannot stop a script that ignores this standard,
   and an archive on the same disk and user profile shares that disk's fate, so every run warns
   until a verified replica exists on another disk.

Non-goals for version 1: cloud-hosted sessions; deleting or pruning anything (live or
archived); uploading archives off the machine; editing a live tape; changing a harness's
retention setting (that stays an informed write under office procedure).

## 5. Where archives live

### 5.1 Archive root

The archive root is resolved in this order, and the resolved path is printed before any write:

1. `--archive-root <path>` on the command line.
2. The `SESSION_ARCHIVE_ROOT` environment variable.
3. The machine's archive configuration file (section 5.4).
4. The platform default: `%LOCALAPPDATA%\session-archive` on Windows,
   `~/Library/Application Support/session-archive` on macOS, `$XDG_DATA_HOME/session-archive`
   (or `~/.local/share/session-archive`) on Linux.

The archive root must never be inside a harness home (`~/.claude`, `~/.codex`, a
`CLAUDE_CONFIG_DIR`, a VS Code profile) or equal to the user home itself. Harness homes are
exactly what gets cleaned up, reinstalled or wiped. The root is also refused inside a git
working tree and inside a folder a sync client manages (OneDrive, Dropbox, iCloud Drive,
Google Drive and similar), because either would carry chat contents somewhere else without a
decision.

A machine may list **replica roots** (another volume, a NAS share) that receive the same
blobs. Replicas are opt-in: adding one prints a warning that every chat, and every secret
pasted into one, will then also live on that disk. Each replica is verified separately (see
rule 5).

### 5.2 Layout

```text
<archive-root>/
  ARCHIVE.json                 # standard version, archive id, created
  MACHINE.json                 # machine id and OS machine identifier, created once (section 5.4)
  LOCK                         # present only while a run is writing (rule 3)
  stores/<store-id>.json       # harness, original root path, config dir, OS user, machine label, first seen
  blobs/sha256/<2 hex>/<hash>  # immutable file contents (tapes, sidecars, index snapshots), optionally zstd
  snapshots/<yyyy>/<snapshot-id>.json  # what one run copied: entries with store, relative path, hash, size, mtime, kind
  index/sessions.jsonl         # derived search index; can be rebuilt from snapshots and blobs at any time
  quarantine/                  # damaged blobs moved aside, never deleted (rule 3)
  tmp/                         # temporary copies while a run writes, removed once placed or abandoned (rule 3)
  exclusions.json              # sessions and files kept out of new snapshots while a secret is removed (section 6)
  journal.jsonl                # append-only log of every operation and its verification
```

Why this shape:

- **Content-addressed blobs** make every write a create-only operation: a blob's name is
  its hash, so a second copy of the same bytes is never written and an existing blob is
  never replaced. Identical tapes across snapshots, stores and machines cost nothing extra.
- **Snapshots are small manifests,** so frequent runs are cheap and each run can be read on
  its own to answer "what did this machine hold on that day".
- **The index is derived,** so a corrupt or old index is fixed by rebuilding, never by
  editing source data.
- **Plain files and JSON** keep the archive readable by any language and inspectable by hand.

Version 1 stores each grown version of a tape as a whole blob. Delta storage for long
append-only tapes is an open question (section 10), not a requirement.

### 5.3 What is captured per harness

Each harness has an **adapter** that names its live closet and classifies files. Classes
are configuration points: `transcript`, `index`, `sidecar` and `memory` are on by default.
`config` is split: skills, agents, commands and instruction files (`CLAUDE.md`, `AGENTS.md`)
are on by default, because they are hard to recreate; settings files are off by default,
because `settings.json` and `config.toml` can hold keys. Adapters match files by pattern, not
by exact extension, because harnesses set sessions aside under names that do not end in
`.jsonl`.

| Harness | transcript | index | sidecar | memory | config | never captured |
|---|---|---|---|---|---|---|
| Claude Code | `projects/**/<id>.jsonl`, and set-aside copies `<id>.orphaned-*.jsonl` and `<id>.jsonl.superseded-*` | `history.jsonl` | `projects/**/<id>/` (subagent tapes, tool results), `tasks/`, `todos/` (older versions), `plans/`, `file-history/` | `projects/<folder>/memory/`, `agent-memory/` | on: skills, agents, commands, `CLAUDE.md`; off: `settings.json` | credentials files, OAuth tokens, `.claude.json` account fields |
| Codex | `sessions/**/rollout-*.jsonl`, `archived_sessions/**` | `state_*.sqlite` (the number changes with Codex versions), optional (rule 8) | session sidecars the adapter verifies | none known | on: `AGENTS.md`; off: `config.toml` | `auth.json`, tokens |
| VS Code Copilot Chat | `workspaceStorage/*/chatSessions/*.jsonl` and `*.json`; `globalStorage/emptyWindowChatSessions/` (chats from a window with no folder) | the matching `workspace.json` | none yet | none known | none | anything else in the profile |

Extra stores are listed in the machine configuration, not added as adapters: each separate
`CLAUDE_CONFIG_DIR` (one per account, for example) and each WSL distribution's home is its own
store for the same adapter.

Compressed tapes (`.jsonl.zst`, `.jsonl.gz`) are captured as they are and flagged; all
filename variants of one session are kept (per the offline audit). The config class exists
because the wipe lost skills and settings too; its defaults stop short of settings files so
that archiving chats never silently widens into archiving keys.

Credentials are excluded by a deny list in the adapter. A file that matches the deny list is
never opened. The snapshot records it as left out, finishes everything else, and the run ends
with the "complete, with files left out" exit code (rule 13) and a message naming the
left-out paths. One stray credentials file must never stop the chats from being saved.

**Importing existing copies.** One-off copies made before this standard exists can be brought
in with `import <folder>`: the files become blobs and a snapshot like any other, and the
snapshot marks the original machine, harness and path as **told, not checked**, with who said
so. Search shows imported entries with that mark. Import reads the folder and never changes it.

### 5.4 Machine configuration

Each OS user has one archive configuration file in a fixed place, outside every harness home
and outside the archive root: `%APPDATA%\session-archive\config.json` on Windows,
`~/Library/Application Support/session-archive/config.json` on macOS,
`$XDG_CONFIG_HOME/session-archive/config.json` (or `~/.config/session-archive/config.json`) on
Linux, or a path given by `SESSION_ARCHIVE_CONFIG`. A person or an office's setup step writes
it; the archiver only reads it. It records: a machine label (chosen by the operator, used
only for display), archive root, replica roots, which stores to capture (default harness
homes plus any extra `CLAUDE_CONFIG_DIR` roots and WSL homes), classes per harness, snapshot
cadence, retry counts, and the retention warning margin. Office-specific values (which
machine, which roots, who may run it) live in that office's private configuration, never in
this public repository.

The **machine id** lives inside the archive root, in `MACHINE.json`, created exclusively on
the first run: a random UUID, never derived from the hostname, beside the operating system's
own machine identifier at that time (see section 8).

## 6. Safety contract

These rules are part of the standard. A tool that breaks one is not conforming.

1. **Sources are read-only.** Live closets are opened for reading only. The archiver never
   moves, renames, truncates or deletes a source file, and never writes inside a harness home.
2. **One write root.** Every write lands below the resolved archive root (or a replica
   root). Before the first write the tool resolves the root to a canonical absolute path,
   following symlinks and junctions, and refuses to run if the path is empty, relative,
   equal to or above the user home, equal to or inside any harness home, or if any
   variable used to build it is unset or empty.
3. **Create-only writes.** A blob or snapshot is written to a temporary file under
   `<archive-root>/tmp/`, hashed, then placed under its final name with an operation that
   fails if the name already exists: a hard link from the temporary file to the final name,
   used wherever the disk supports hard links, because it is one step. Only where it does not
   (some network shares) is an exclusive copy (`COPYFILE_EXCL`, `O_EXCL`) used. A plain rename
   is not used, because it silently replaces an existing file on every common platform, and
   checking first leaves a window for another run.

   An exclusive copy can be cut short by a crash and leave a partial file under its final
   name. So before a run counts an existing blob as present, it checks the blob's size
   against the source; full hashes are re-checked on a schedule. A blob that fails either
   check is reported, moved into `quarantine/` under its hash and the date, and the good copy
   is written under the final name.

   One `LOCK` file per archive root, created exclusively and holding the machine id, process
   id and process start time, keeps two runs from writing at once. A stale lock is broken
   automatically only when it was made on this machine and the process that made it is gone,
   compared by process id and start time. Otherwise the run stops and says so loudly, so that
   scheduled runs do not stop unnoticed.

   These are the only files a tool replaces, moves or removes, and no others: the run's own
   temporary files under `tmp/`, removed after their content is placed or abandoned; the
   derived index under `index/`, which a rebuild writes to a temporary file and then swaps in;
   the `LOCK` file, removed at the end of the run that made it; a damaged blob, moved into
   `quarantine/` and never deleted; `exclusions.json`, which the secret-removal procedure
   edits; and `MACHINE.json`, replaced only when the operator confirms a new machine id after
   a clone (section 8), with the old content kept in the journal. The journal itself is only
   ever appended to. Every other file in the archive, once written, is never replaced or
   deleted by a tool.
4. **Dry run by default.** Every command that would write prints its plan first: source
   stores, file count, total bytes, destination root, and new blobs. It writes only with an
   explicit `--apply`.
5. **Verify after write.** Each new blob is read back and its hash compared. A snapshot is
   complete only when every entry verifies; partial snapshots are kept and marked, not hidden.
   A replica on a network share is read back once at the end of the run and re-verified on a
   schedule, and archive discovery shows the date of each replica's last verification,
   because a read right after a write can come from a cache.
6. **Journal everything.** Each run appends what it planned, what it wrote, what it verified
   and what failed.
7. **No delete verb.** Version 1 has no command that removes anything. Pruning old archives,
   if ever needed, is a separate tool with its own review.
8. **Copy live files by their write pattern.** Append-only tapes (Claude Code and Codex
   `.jsonl`) can be copied while a session runs: the copy is a valid prefix up to its last
   complete line, and the snapshot records the byte offset where that line ends, the size and
   mtime, and whether a writer may have been active. Files a harness rewrites whole are
   copied, then the source's size and mtime are checked again; if either changed, the copy is
   discarded and retried (three times, a second apart, by default; a configuration point),
   then recorded as unstable. Copilot's `.json` chats and its `.jsonl` chats are both treated
   as rewritten, because VS Code rewrites a `.jsonl` chat whole once it holds more than 512
   entries.

   The Codex index is **optional**. Opening a SQLite database in WAL mode, even read-only, can
   create `-shm` and `-wal` files beside it, which would break rule 1. So the archiver copies
   the database and any `-wal` file into `tmp/`, checks that neither changed during the copy,
   and opens only the copy. Where no SQLite reader is available (Node 20 has none built in, and
   the `sqlite3` program is often missing), the run says so, saves the tapes without the index,
   and still counts them as saved.
9. **Protect before risky work.** Before any tool writes inside a harness home (installing
   skills, changing settings, moving a birth folder), it calls the archiver's
   `snapshot --before "<reason>"` entry point and records the returned snapshot id in its own
   journal. If the snapshot ends with the "failed" exit code (rule 13), the risky write does
   not proceed. A snapshot that is complete with files left out does not stop it, with one
   exception: when a file that was not saved lies inside the folder the risky write is about
   to change, the write waits until that file is saved or a person accepts the risk. The
   owner of this step is the tool doing the risky write; the office procedure
   for user-folder writes adds it as a required step beside its existing backup step, and
   `fleet-preflight` reports tools known to write in harness homes without it.
10. **Tests never touch a real home.** Conformance tests use synthetic fixture stores and
    temporary archive roots, as this repository's contributing rules already require.
11. **An archive is as sensitive as a credentials file.** Transcripts can hold keys that were
    pasted into a chat or printed by a command, and a file-name deny list cannot see those.
    The archive root and its files are created readable only by their owner (mode `0700`/`0600`
    on POSIX, an owner-only ACL on Windows), and the archiver refuses to write if the root is
    readable by others. On Windows, SYSTEM and the Administrators group do not count as
    others, because they can read every ordinary profile folder. Archives are never
    committed, uploaded or attached anywhere.
12. **Say what the archive holds.** Every run prints the archive's total size and the newest
    verified replica, and warns while no replica on another disk has verified.
13. **Separate exit codes.** `0`: complete. `3`: complete, with files left out (denied
    credentials files, unstable copies, an unavailable optional index), each named. `1`:
    failed (no snapshot, or entries that did not verify). Only `1` stops a risky write under
    rule 9.

**Removing a leaked secret.** Tools have no delete verb, so removing a secret is a deliberate
act by the machine's owner, or an agent they name for that one removal, following a written
procedure. A second agent checks the list of files before anything is deleted, because it
cannot be undone.

1. **Start with the live copies.** A pasted secret sits in more than the chat's own tape: the
   prompt history (`history.jsonl`, which holds what was typed in every session), the
   session's sidecar folder, `file-history/`, `plans/` and `memory/` can hold it too, and the
   next run would save each again under a new hash. Add the session (harness, store id,
   session id) and every live file found to hold the secret (by the guarded search below) to
   `exclusions.json` first; runs
   then skip them and report that they did. The owner decides how each live copy is dealt
   with through the harness's own means; this standard never edits a live file.
2. **Find every version.** A file that grew for a month holds the secret in every saved
   version since it appeared. Use the index and the snapshots to list every blob of that
   session and of each excluded file, across all snapshots and replicas, not one blob. A
   search of the archive's blobs for the secret itself confirms nothing was missed.

   **Guarded search.** The search reads the secret inside its own process from where it is
   stored. The secret is never a command argument, never typed into a chat and never printed.
   The output is file names and hashes only. Where no such search is available, skip it and
   remove by session and file instead. A search run the plain way would put the secret into
   the searching agent's own chat, and the next snapshot would archive it again.
3. **Check and delete.** The second agent checks that list; then the blobs are deleted by hand
   in the archive and every replica.
4. **Record.** Append a `removed` entry to the journal naming the session, the blob hashes,
   the reason, who removed and who checked; rebuild the index. Readers treat a blob listed as
   removed as intentionally absent, not as corruption.
5. **Release.** Once each live copy is dealt with, remove its entry from `exclusions.json`.

A later version may add a reviewed `forget` command that does exactly these steps; it is out
of scope for version 1.

## 7. Discovery over archives

Archive closets join the closet registry proposed in issue #23. `sesh-hound` and later
tools read them through the same interface as live closets:

- A source selector: `--source live`, `--source archive`, or `--source all`. Once the archive
  reader is accepted, the human view defaults to `all` with presence shown, and `--json`
  defaults to `live`, because other tools act on what it returns; a tool that wants archives
  asks for them explicitly.
- `--archive-root <path>` (repeatable) adds archives beyond the machine's configured root,
  such as one restored from another machine or mounted from an old drive.
- `--source archive` reads archives only. It must leave every live folder out, including the
  default homes, unlike `--config-dir`, which adds a folder to the usual ones.
- Archive search reads `index/sessions.jsonl` and never decompresses whole tapes to list
  them. Each index row holds harness, store id, session id, original cwd, title, first and
  last event times, line count, byte size, content hash, parent or fork ids found in the
  tape, and the snapshots that contain it.
- Each result carries a **presence** field: `live`, `archived`, or `both`, and for `both`
  whether the live tape is identical to, ahead of, or diverged from the newest archived
  version. A backed-up session that is still installed shows once.
- `--json` output keeps every version and location, so a caller can always see the full set
  even when the human view collapses them.

Discovery stays read-only and stays metadata: finding an archived session is not permission
to restore, resume or contact it.

## 8. Identity, deduplication and disambiguation

Identity uses three keys, never one:

- **Store id:** a hash of the machine id (section 5.4), harness, OS user and the canonical
  root path. It is computed, not written into the store, so the archiver never has to mark a
  source. A label is not part of it, because labels change, get reused, and get cloned with a
  machine image. Copying an archive root or cloning a machine copies `MACHINE.json`, and the
  machine id with it, so `MACHINE.json` also records the operating system's own machine
  identifier (for example `/etc/machine-id` or Windows' `MachineGuid`); when that differs
  from the current one, the archiver stops and asks the operator to confirm a new machine id
  before writing.
- **Session id:** the harness's own id. For Codex, the filename UUID, because a `session_id`
  inside the content can name a parent after a resume or fork (a gotcha `sesh-hound` already
  documents).
- **Content hash** of the full tape. To prove an archived copy is the start of a live tape
  ("ahead"), hash the live file's first bytes up to the archived size and compare with the
  blob's own hash; no extra field is needed. A shared first few records do not prove it,
  because every fork shares them. Where two copies part is found by comparing them record by
  record, only when someone asks.

How each case is recognized and shown:

| Case | How it is recognized | Shown as |
|---|---|---|
| Same tape archived twice, unchanged | same content hash | one entry; both snapshots listed |
| Live tape grew since the last snapshot | same store and session id; the live file's first bytes, up to the archived size, hash to the blob | one entry, presence `both`, live `ahead` |
| Same store and id, but the harness rewrote the file (Copilot) | same store and session id; no byte-prefix match | one entry with versions, marked `rewritten`; every version kept |
| Archived copy longer than the live one | same store and session id; live file shorter than the newest archived version | one entry, marked `live shorter`, and reported, because the live chat lost content |
| Backed up and still installed, unchanged | same store, session id and hash | one entry, presence `both`, `identical` |
| Store cloned to another machine or folder, not continued | different store id, same session id, identical bytes or a byte prefix | one lineage, two locations, marked `replica` |
| Cloned store continued in both places | different store ids, same session id, common prefix then different records | two entries linked as `divergent same-id copies`; never merged |
| Native fork (Claude `--fork-session`, Codex fork) | new session id; parent id in the tape or shared prefix | two entries with a parent edge |
| Birth folder moved (slug changed) | same session id and content under a different project folder | one entry, both paths recorded |
| Session set aside by Claude Code (`.orphaned-`, `.superseded-` names) | same session id in the file name | one entry, the set-aside copies listed as versions |
| Imported one-off copy | from `import`, provenance told, not checked | joined by the rules above, with the told-not-checked mark kept |
| Compressed and plain variants of one tape | same session id, different filenames; hash after decompression | one entry, all variants kept |
| Child tape carrying inherited parent metadata | adapter reads the child's opening metadata first | child keeps its own id; inherited id recorded as a parent edge |

The rule from the transfer model holds throughout: a session id alone never proves two
tapes are the same session, and a match is never resolved by deleting or overwriting one side.

## 9. Restore

Restore turns an archive entry into a session someone can read or continue. It reuses the
transfer model rather than a new mechanism:

1. **Choose** an entry and version from archive discovery.
2. **Plan** a transfer unit (see [`TRANSFER_UNIT.md`](../transfer-model/TRANSFER_UNIT.md))
   with one of the existing continuity intents:
   - `archive` (the default): a read-only lens. Render with `sesh-bee`, or place the tape in
     a scratch harness home (a temporary `CLAUDE_CONFIG_DIR` or Codex home) to browse it.
     The live home is untouched. A scratch Claude Code home has no settings, so it would use
     the 30-day default; the restore writes a settings file there with a long retention value
     (the scratch home is the restore's own, not the user's) and sets file dates as in step 4.
   - `fork`: a new session id, so the restored chat continues independently and cannot
     collide with anything already there.
   - `exclusive-continuation`: the original id in the live home. Allowed only when no file
     with that id exists in the destination store and the source writer is known to be
     stopped. Otherwise the restore refuses and suggests a fork.
3. **Deliver** with `sesh-stork` (Claude Code, which places the tape under the destination
   cwd's project folder) or `sesh-beaver` (Codex, which forks and registers the thread
   through the app-server API, because an unindexed Codex tape does not resume). The project
   folder is not always derivable from the cwd, because `CLAUDE_CODE_PROJECT_DIR_NAME` can
   rename it, so the snapshot records the actual folder name and restore uses it.
4. **Set file dates and verify.** Claude Code's cleanup goes by the file's own modification
   date, not the dates inside, and some copies (on Windows, likely) keep the old date. So the
   restored file's modification date is set to now, and the original date is written in the
   journal. The restored file's hash is taken **before** `sesh-stork`'s start check, because
   that check resumes the session and appends to it. The journal records the hash, where the
   file went, the original date, and the delivery tool's own acceptance result.

**Delivery refuses to replace a session.** Since 2026-12-28 `sesh-stork` refuses a destination
that already holds a different session, with a test that failed before the fix. Restore
depends on that behavior; any other delivery path must show the same refusal and test before
restore may use it.

**What version 1 covers:**

| Harness | Read-only lens | Fork | Exclusive continuation |
|---|---|---|---|
| Claude Code | `sesh-bee` rendering, or a scratch home | not in version 1: Claude Code's own `--fork-session` needs the original session live, and no converter gives a restored tape a new id yet | `sesh-stork` |
| Codex | raw tape view, or a scratch Codex home (no renderer yet) | `sesh-beaver` native fork | `sesh-beaver` |
| VS Code Copilot Chat | raw file view only | not in version 1 | not in version 1 |

Restore never overwrites a live file and never deletes the archived copy. Restoring into a
live harness home is an informed write under office procedure; the read-only lens is not.

## 10. Where the standard and the tools live

Fleet organizations are named `{RELATION}-OF/{SUBJECT}`: the organization is the relation and
says what kind of thing a repository holds and what it is for; the repository names its
subject; the singular or plural form of the relation says whether it holds one thing or many.
Capability relations (protocol, tools, skill, rules, policy, routines, agents) take the
activity as their subject; structure relations (states, deaths, machine, memories) take the
object noun whose structure they describe. Parts of one capability use one subject spelling
in every organization, so swapping the relation finds the other parts.

This design covers two capabilities and one existing one:

- **`local-agent-session-archiving`**: making, checking and keeping copies. It names the
  activity, not the archive it produces, and keeps the `local-agent` qualifier of its sibling.
- **`local-agent-session-restoration`**: turning a copy back into a readable or resumable
  session. It is the inverse activity, with its own tools and rules.
- **`local-agent-discovery`** (this repository): finding sessions, which now includes finding
  archived ones. Finding is discovery; archiving and restoring are not.

| Part | Home | Audience |
|---|---|---|
| The one versioned archiving standard: layout, schemas, identity, safety contract | `PROTOCOL-OF/local-agent-session-archiving` | public, any agent |
| Archiver, import and verify commands | `TOOLS-OF/local-agent-session-archiving` | public, any agent |
| Restore planning and the read-only lens | `TOOLS-OF/local-agent-session-restoration` | public, any agent |
| Reading archive closets in discovery | `TOOLS-OF/local-agent-discovery` | public, any agent |
| How an agent archives, and how it restores | `SKILL-OF/local-agent-session-archiving`, `SKILL-OF/local-agent-session-restoration` | public, any agent |
| The fixed safety rules (section 6) | `RULES-OF/local-agent-session-archiving`, and restoration's refuse-to-overwrite rules in `RULES-OF/local-agent-session-restoration` | public, any agent |
| The scheduled snapshot, as scheduler templates | `ROUTINES-OF/local-agent-session-archiving` | public, any agent |
| Agents whose specialty is archiving or restoring | `Agents-Of/local-agent-session-archiving`, `Agents-Of/local-agent-session-restoration` | public, any agent |
| The abstract lifecycle of an archived copy (live, snapshotted, verified, quarantined, excluded, removed, restored) | `STATES-OF/local-agent-session-archive-lifecycle` | public, any agent |
| How sessions are lost (retention cleanup, a project's low setting, a wipe, an overwrite), as an abstract catalog | `DEATHS-OF/local-agent-session` | public, any agent |
| The fleet's chosen values at the configuration points | the fleet's private policy repository for this capability | private, the fleet |
| Each machine's stores, replica disks, schedule and run receipts, with no chat text | a private machine repository per machine | private, the fleet |
| Curated memories an agent keeps from its own archive, scrubbed | a private memories repository per agent | private, the fleet |
| The archives themselves | no repository: the machine and its replica disks | the machine's owner only |

The table names the right home for each part; it does not create any repository. Each one is
created when it has something to hold, by the agent that builds that part, and none of them
exists yet.

The working folder name of this document, `session-archive`, is kept only until the document
moves to the protocol repository.

This design document lives in this repository only for review. Once settled, the normative
parts move to the protocol repository and are released under their own tags
(`local-agent-session-archiving-protocol-v1.0.0`). Tools declare which protocol version they read and
write, and `ARCHIVE.json` records the version that wrote it, so a reader can refuse a newer
major version instead of misreading it. The archiver keeps the working name `sesh-squirrel`;
restore composes `sesh-stork`, `sesh-beaver` and `sesh-bee`. An existing parser for Copilot's
session files elsewhere in the fleet is a candidate to move into the tools repository.

Earlier drafts recommended keeping everything in this repository. That would make "tools of
local agent discovery" hold things that are not discovery, so it is withdrawn.

## 11. Retention and cadence

**The archive never depends on a retention setting.** Claude Code's `cleanupPeriodDays` is a
hint, never protection. A long value protects only while every settings file that Claude Code
reads says so, and nothing watches that. The archive's protection comes from independent
copies outside every harness home, taken often enough to beat the shortest window any
settings file could produce.

What the cleanup does, tested by a reviewer on Claude Code 2.1.358 on Linux with made-up
sessions in throwaway folders, and consistent with Claude Code's own documentation for the
`.claude` folder (behavior may differ in other versions; tools record the version they saw):

| Settings | Session file untouched for 60 days | Untouched for 3 days |
|---|---|---|
| no settings file, an empty one, or no retention key | deleted | kept |
| user setting 3650 or 36500 | kept | kept |
| broken JSON in the user's or the project's file, or the number written as text | kept: the cleanup does not run | kept |
| user setting 3650, and one project's own settings file says 1 | **deleted, in every project** | **deleted** |

- The cleanup goes by the session **file's own modification date**, not the dates inside it.
- It runs about once a day, at a session start.
- It removes the session's folder with its subagent tapes, and leaves `memory/` alone.

So the real risks are a **lost** setting (a reset or deleted file, a removed key), which
silently returns to 30 days, and **one project's low setting**, which deletes other projects'
sessions whatever the user's own setting says. A malformed file pausing the cleanup in this
version is not something to rely on either.

- **Cadence beats the shortest window, not the setting.** The machine configuration's snapshot
  cadence must be shorter than the shortest window any settings file could produce: the
  30-day default, or the lowest value in any project settings file the check knows of,
  whichever is lower, whatever the user's own setting says. The default is daily. Every run prints
  the archive's size (rule 12); the daily default is provisional until real archives are
  measured, because a tape that grows all month is stored whole each day in version 1.
- **What runs the daily snapshot:** the operating system's own scheduler, set up per machine
  (Task Scheduler on Windows, launchd on macOS, a systemd user timer or cron on Linux). It
  runs whether or not any agent session is open. The office's setup step installs the
  schedule; the standard names the command it runs.
- **Snapshot before launch.** Cleanup runs when a session starts, so the safest moment to copy
  is just before one starts. Launchers in this repository (`sesh-falcon`, and any wrapper an
  office uses to start agents) call `snapshot --before launch` first when an archive is
  configured. A launch is not blocked if that snapshot fails, but the failure is printed and
  journaled. Sessions started from VS Code or by typing `claude` pass by every launcher,
  which is why the scheduled snapshot exists.
- **Detect loss, not just risk.** Each snapshot compares the live closet with the previous
  snapshot and reports tapes that have vanished from the live closet since then ("N sessions
  no longer in the live store; archived copies verified"). A sudden drop is reported as a
  probable cleanup or wipe, with the dates of the vanished tapes, so the cause is found the
  same day.
- **Detect a fallback before it bites.** `fleet-preflight` and every archiver run read each
  settings layer the harness reads (user, managed, and the project and local files of every
  project folder the stores know of) read-only and report, per layer: file missing, file not
  valid JSON or the value written as text, retention key absent, and the **lowest retention
  value found in any project**, with the project that sets it. A missing user setting or any
  project value shorter than the cadence margin is a loud warning. The check reports; it
  never edits a settings file.
- **Warn on age.** The archiver warns when a live tape's own modification date is within the
  warning margin of the shortest window found above and the tape has no verified snapshot.
- **Changing a retention setting** stays outside this standard. It is an informed write to the
  user's settings under office procedure. Claude Code's settings reference gives a default of
  30 days and a minimum of 1, and suggests a large value such as 3650 for long keeping; a
  project's own settings can override the user setting.

## 12. Configuration points

| Point | Default | Set by |
|---|---|---|
| Archive root | platform default (5.1) | flag, environment, machine config |
| Replica roots | none | machine config |
| Stores captured | default harness homes | machine config; extra config dirs listed explicitly |
| Classes per harness | transcript, index, sidecar, memory on; config on for skills, agents, commands and instruction files, off for settings files | machine config |
| Copy retries for rewritten files | 3, a second apart | machine config |
| Compression | none in version 1; zstd optional when the runtime supports it | machine config |
| Snapshot cadence | daily by the system scheduler, and before each launch; must beat the shortest window (30-day default or the lowest project value) | machine config, office policy |
| Retention warning margin | 7 days | machine config |
| Discovery source | human view `all` with presence; `--json` `live` | flag |
| Machine id | random UUID, created once | archiver, in `MACHINE.json` inside the root |
| Configuration file | fixed per-user place (5.4) | person or office setup step; never the archiver |
| Replica verification schedule | weekly re-verify | machine config |
| Restore intent | `archive` (read-only lens) | flag per restore |

## 13. Acceptance after settlement

Building happens in a later round. When it does, the work is accepted in this order:

1. Protocol and schema merged and tagged in the protocol repository.
2. Archiver passes synthetic fixture tests on Linux and Windows: dry run writes nothing;
   refuses every bad root in rule 2 (including an empty variable and the user home itself);
   second run writes no duplicate blobs; a grown tape is recognized as `ahead` by byte-prefix
   hash; a denied credentials file is left unopened, the rest completes, and the run exits `3`.
3. Archive discovery returns one row per session across live and archived fixtures for every
   case in section 8, and `--source archive` reads no live folder.
4. Restore passes the read-only lens, Codex fork, exclusive continuation and refused-overwrite
   cases on fixtures, and every restored file has today's modification date.
5. Safety tests: a plain-rename race cannot replace a blob; a partial blob is caught by size
   and quarantined; two concurrent runs on one root are serialized by the lock; a stale lock
   from a dead process on the same machine is broken and any other is not; a root inside a
   git working tree, a synced folder, or readable by others is refused; a rewritten file that
   changes during copy is retried; the Codex index is read from a copy and no file appears
   beside the original; with no SQLite reader the run exits `3`, not `1`.
6. Retention check: on fixture settings, it reports a missing key, broken JSON, a value written
   as text, and a low value in one project as the shortest window.
7. A pilot on one real machine, run by that machine's steward agent after the operator's
   approval: a dry-run plan reviewed before `--apply`, one snapshot, an import of any existing
   one-off copy, and it ends with **one old session opened read-only from the archive** on
   that machine. An archive counts as working only then.

## 14. Open questions for reviewers

Answered in review and folded in: home (superseded by the owner's 0.7 direction, now
section 10); delta storage (no, print size and measure
first); config class (on for skills, agents, commands and instruction files, off for
settings); store id (random machine id, label for display only); default search (people see
both, `--json` stays live); replica verification (read back once, then scheduled re-verify
with a shown date); retries (three, a second apart, configurable); stale lock (broken only
when made on this machine by a process that is gone); secret removal (the owner or an agent
they name, with a second agent checking the file list); harnesses (Claude Code, Codex desktop
and command line, Copilot in VS Code; separate config dirs and WSL homes are extra stores).

Still open:

1. The pilot machine's steward confirms the harness list and store list at the pilot.
2. Should a future Claude Code fork for restored tapes come from a converter in this
   repository (a new id written into a copy of the tape), or wait for a native harness
   feature?
3. Which office procedure step installs the daily schedule, and who checks it is still
   installed after an OS reinstall?
