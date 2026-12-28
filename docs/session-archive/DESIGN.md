# Session archive and restore: design round

Status: **draft for review, version 0.3 (2026-12-28).** This is a design, not an
implementation. Nothing in this document adds code, changes a discovery command, or
authorizes any agent to copy, move or restore a session on any machine. Building starts
only after reviewers settle the open questions at the end.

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
   the setting fails open, so a reset or malformed settings file silently returns to the
   30-day default and the next start deletes everything older.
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
| `AS/sesh-stork`, `AS/sesh-beaver` | Deliver a finished session file into a harness store and verify it opens; native Codex fork and index repair. | The restore path. They already refuse copy-onto-self and avoid archive/delete APIs that cascade. |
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
  ARCHIVE.json                 # standard version, archive id, machine label, created
  stores/<store-id>.json       # harness, original root path, config dir, OS user, machine label, first seen
  blobs/sha256/<2 hex>/<hash>  # immutable file contents (tapes, sidecars, index snapshots), optionally zstd
  snapshots/<yyyy>/<snapshot-id>.json  # what one run copied: entries with store, relative path, hash, size, mtime, kind
  index/sessions.jsonl         # derived search index; can be rebuilt from snapshots and blobs at any time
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
are configuration points: `transcript`, `index` and `sidecar` are on by default. `config` is
split: skills, agents, commands and instruction files (`CLAUDE.md`, `AGENTS.md`) are on by
default, because they are hard to recreate; settings files are off by default, because
`settings.json` and `config.toml` can hold keys.

| Harness | transcript | index | sidecar | config (opt-in) | never captured |
|---|---|---|---|---|---|
| Claude Code | `projects/**/<id>.jsonl` | `history.jsonl` | `projects/**/<id>/` (subagent tapes, tool results), todos, plans | on: skills, agents, commands, `CLAUDE.md`; off: `settings.json` | credentials files, OAuth tokens, `.claude.json` account fields |
| Codex | `sessions/**/rollout-*.jsonl`, `archived_sessions/**` | `state_5.sqlite` taken through SQLite's backup API, never a raw file copy | session sidecars the adapter verifies | on: `AGENTS.md`; off: `config.toml` | `auth.json`, tokens |
| VS Code Copilot Chat | `workspaceStorage/*/chatSessions/*.jsonl` and `*.json` | the matching `workspace.json` | none yet | none | anything else in the profile |

Compressed tapes (`.jsonl.zst`, `.jsonl.gz`) are captured as they are and flagged; all
filename variants of one session are kept (per the offline audit). The config class exists
because the wipe lost skills and settings too; its defaults stop short of settings files so
that archiving chats never silently widens into archiving keys.

Credentials are excluded by a deny list in the adapter. A file that matches the deny list is
never opened. The snapshot records it as left out, finishes everything else, and the run ends
with a non-zero exit code and a message naming the left-out paths. One stray credentials file
must never stop the chats from being saved.

### 5.4 Machine configuration

Each machine has one archive configuration file, outside every harness home, beside the
archive root (for example `<archive-root>/../session-archive.config.json`, or a path given by
`SESSION_ARCHIVE_CONFIG`). It records: a **machine id** (a random UUID created once, the first time the archiver runs
on that machine, and never derived from the hostname), a machine label (chosen by the
operator, used only for display), archive root, replica roots, which stores to capture (default harness homes plus
any extra `CLAUDE_CONFIG_DIR` roots), classes per harness, snapshot cadence, and the
retention warning margin. Office-specific values (which machine, which roots, who may run it)
live in that office's private configuration, never in this public repository.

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
   or an exclusive copy (`COPYFILE_EXCL`, `O_EXCL`). A plain rename is not used, because it
   silently replaces an existing file on every common platform, and checking first leaves a
   window for another run. One lock file per archive root (created exclusively, holding the
   run id and process id) keeps two runs from writing at once; a stale lock is reported, not
   broken automatically.

   Exactly two kinds of file are replaced or removed, and no others: the run's own temporary
   files under `tmp/`, removed after their content is placed or abandoned; and the derived
   index under `index/`, which a rebuild writes to a temporary file and then swaps in. Every
   other file in the archive, once written, is never replaced or deleted by a tool.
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
8. **Copy live files by their write pattern.** Append-only `.jsonl` tapes can be copied while
   a session runs: the copy is a valid prefix up to its last complete line, and the snapshot
   records the byte offset where that line ends, the size and mtime, and whether a writer may
   have been active. Files a harness rewrites whole (Copilot's `.json` chats, other JSON
   state) are copied, then the source's size and mtime are checked again; if either changed,
   the copy is discarded and retried a bounded number of times, then recorded as unstable.
   SQLite indexes go through the backup API.
9. **Protect before risky work.** Before any tool writes inside a harness home (installing
   skills, changing settings, moving a birth folder), it calls the archiver's
   `snapshot --before "<reason>"` entry point and records the returned snapshot id in its own
   journal. If the snapshot cannot be taken or does not verify, the risky write does not
   proceed. The owner of this step is the tool doing the risky write; the office procedure
   for user-folder writes adds it as a required step beside its existing backup step, and
   `fleet-preflight` reports tools known to write in harness homes without it.
10. **Tests never touch a real home.** Conformance tests use synthetic fixture stores and
    temporary archive roots, as this repository's contributing rules already require.
11. **An archive is as sensitive as a credentials file.** Transcripts can hold keys that were
    pasted into a chat or printed by a command, and a file-name deny list cannot see those.
    The archive root and its files are created readable only by their owner (mode `0700`/`0600`
    on POSIX, an owner-only ACL on Windows), and the archiver refuses to write if the root is
    readable by others. Archives are never committed, uploaded or attached anywhere.
12. **Say what the archive holds.** Every run prints the archive's total size and the newest
    verified replica, and warns while no replica on another disk has verified.

**Removing a leaked secret.** Tools have no delete verb, so removing a secret is a deliberate
act by a person (or an agent the owner names), following a written procedure: find the
affected blobs through the index; delete those blob files by hand in the archive and in every
replica; append a `removed` entry to the journal naming the blob hashes, the reason and who
did it; rebuild the index. Readers treat a blob listed as removed as intentionally absent, not
as corruption. A later version may add a reviewed `forget` command that does exactly these
steps; it is out of scope for version 1.

## 7. Discovery over archives

Archive closets join the closet registry proposed in issue #23. `sesh-hound` and later
tools read them through the same interface as live closets:

- A source selector: `--source live`, `--source archive`, or `--source all`. Once the archive
  reader is accepted, the human view defaults to `all` with presence shown, and `--json`
  defaults to `live`, because other tools act on what it returns; a tool that wants archives
  asks for them explicitly.
- `--archive-root <path>` (repeatable) adds archives beyond the machine's configured root,
  such as one restored from another machine or mounted from an old drive.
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
  machine image. Cloning a machine copies its configuration, and the machine id with it, so
  the configuration also records the operating system's own machine identifier (for example
  `/etc/machine-id` or Windows' `MachineGuid`); when that differs from the recorded one, the
  archiver stops and asks the operator to confirm a new machine id before writing.
- **Session id:** the harness's own id. For Codex, the filename UUID, because a `session_id`
  inside the content can name a parent after a resume or fork (a gotcha `sesh-hound` already
  documents).
- **Content hash** of the full tape, plus a **prefix hash** of the first N complete records
  for lineage checks.

How each case is recognized and shown:

| Case | How it is recognized | Shown as |
|---|---|---|
| Same tape archived twice, unchanged | same content hash | one entry; both snapshots listed |
| Live tape grew since the last snapshot | same store and session id; archived bytes are a prefix of the live tape | one entry, presence `both`, live `ahead` |
| Backed up and still installed, unchanged | same store, session id and hash | one entry, presence `both`, `identical` |
| Store cloned to another machine or folder, not continued | different store id, same session id, identical or prefix bytes | one lineage, two locations, marked `replica` |
| Cloned store continued in both places | different store ids, same session id, common prefix then different records | two entries linked as `divergent same-id copies`; never merged |
| Native fork (Claude `--fork-session`, Codex fork) | new session id; parent id in the tape or shared prefix | two entries with a parent edge |
| Birth folder moved (slug changed) | same session id and content under a different project folder | one entry, both paths recorded |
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
     The live home is untouched.
   - `fork`: a new session id in the live home, so the restored chat continues independently
     and cannot collide with anything already there.
   - `exclusive-continuation`: the original id in the live home. Allowed only when no file
     with that id exists in the destination store and the source writer is known to be
     stopped. Otherwise the restore refuses and suggests a fork.
3. **Deliver** with `sesh-stork` (Claude Code, which places the tape under the destination
   cwd's project slug) or `sesh-beaver` (Codex, which registers the thread through the
   app-server API, because an unindexed Codex tape does not resume).
4. **Verify** and journal: the restored file's hash, where it went, and the delivery tool's
   own acceptance result.

**Restore is blocked on delivery.** Today `sesh-stork` copies over an existing session file
with the same id without warning (it uses a plain copy; a reviewer reproduced a newer session
being replaced by an older backup on `main`). Restore under this standard may not use any
delivery path until that path refuses an existing destination by default, with an exclusive
create, and has a test for it. That fix is tracked separately from this design.

Restore never overwrites a live file and never deletes the archived copy. Restoring into a
live harness home is an informed write under office procedure; the read-only lens is not.

## 10. Where the standard and the tools live

Options:

| Option | Shape | Strengths | Costs |
|---|---|---|---|
| A | Standard and archive/restore tools both in this repository | Reuses the closet registry, identity rules, adapters, fixtures, packaging, review and promotion policy already here; one place to change discovery and archive together | One repository grows; non-JavaScript implementers depend on a JS repository for the spec |
| B | Archive/restore tools in a new repository; this repository publishes the standard | Separate release cadence | Two copies of the closet registry and identity logic, kept in step by hand; the duplication this fleet is trying to remove |
| C | A standard-only repository; discovery and archive tools in separate repositories that both cite it | Cleanest separation | Three repositories and three review queues before any of it is useful |

**Recommendation: A, with the standard published as its own versioned artifact inside this
repository.** The first review agreed and knew of no other plan for shared standards. The normative parts (layout, manifest and index schemas, adapter rules, safety
contract, identity rules) move into `docs/session-archive/SPEC.md` and
`docs/session-archive/archive.schema.json` once settled, released under their own tags
(`session-archive-spec-v1.0.0`). Tools declare which spec version they read and write, and
`ARCHIVE.json` records the version that wrote it, so a reader can refuse a newer major
version instead of misreading it. The archiver becomes a new animal under `AS/` (working
name `sesh-squirrel`); restore composes the existing `sesh-stork`, `sesh-beaver` and
`sesh-bee`.

Splitting into option B or C becomes the right move if a second implementation in another
language appears, or if the archive tools need a release cadence that discovery cannot
follow. The versioned spec makes that split mechanical when it comes.

The policy layer lives elsewhere, citing this spec: who may run the archiver, on which
machines, at what cadence, and the approval for reading a user home go into a procedure in
Agents-Of/office-procedures beside the user-folder write rule. Machine-specific values stay
in each office's private configuration. The usage procedure for agents goes into the
SKILL-OF discovery skill.

## 11. Retention and cadence

**The archive never depends on a retention setting.** Claude Code's `cleanupPeriodDays` fails
open: if the settings file is reset, deleted, or made unreadable by one stray quote or brace,
Claude Code does not see the custom value, falls back to its 30-day default, and deletes every
older transcript at its next start. A long retention value is therefore treated as a hint,
never as protection. The archive's protection comes from independent copies outside every
harness home, taken often enough to beat the shortest window a fallback could produce.

- **Cadence beats the fallback, not the setting.** The machine configuration's snapshot cadence
  must be shorter than the shortest window the harness could fall back to (30 days for Claude
  Code today), whatever the configured retention says. The default is daily. Every run prints
  the archive's size (rule 12); the daily default is provisional until real archives are
  measured, because a tape that grows all month is stored whole each day in version 1.
- **Snapshot before launch.** Cleanup runs when a session starts, so the safest moment to copy
  is just before one starts. Launchers in this repository (`sesh-falcon`, and any wrapper an
  office uses to start agents) call `snapshot --before launch` first when an archive is
  configured. A launch is not blocked if that snapshot fails, but the failure is printed and
  journaled.
- **Detect loss, not just risk.** Each snapshot compares the live closet with the previous
  snapshot and reports tapes that have vanished from the live closet since then ("N sessions
  no longer in the live store; archived copies verified"). A sudden drop is reported as a
  probable cleanup or wipe, with the dates of the vanished tapes, so the cause is found the
  same day.
- **Detect a fallback before it bites.** `fleet-preflight` and every archiver run read each
  settings layer the harness reads (user, project, local, managed) read-only and report, per
  layer: file missing, file unreadable or not valid JSON, retention key absent, or a value
  shorter than the cadence margin. Any of these is a loud warning, because it means the
  harness will use its default at the next start. The check reports; it never edits a
  settings file.
- **Warn on age.** The archiver warns when a live tape is within the warning margin of the
  30-day fallback date and has no verified snapshot.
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
| Classes per harness | transcript, index, sidecar on; config on for skills, agents, commands and instruction files, off for settings files | machine config |
| Compression | none in version 1; zstd optional when the runtime supports it | machine config |
| Snapshot cadence | daily, and before each launch; must beat the 30-day fallback, not the configured retention | machine config, office policy |
| Retention warning margin | 7 days | machine config |
| Discovery source | human view `all` with presence; `--json` `live` | flag |
| Machine id | random UUID, created once | archiver, stored in machine config |
| Replica verification schedule | weekly re-verify | machine config |
| Restore intent | `archive` (read-only lens) | flag per restore |

## 13. Acceptance after settlement

Building happens in a later round. When it does, the work is accepted in this order:

1. Spec and schema merged and tagged.
2. Archiver passes synthetic fixture tests on Linux and Windows: dry run writes nothing;
   refuses every bad root in rule 2 (including an empty variable and the user home itself);
   second run writes no duplicate blobs; grown tapes produce prefix lineage; credentials on
   the deny list fail the capture.
3. Archive discovery returns one row per session across live and archived fixtures for every
   case in section 8.
4. Delivery refuses an existing same-id destination by default, with a test; then restore
   passes the read-only lens, fork and refused-overwrite cases on fixtures.
5. Safety tests: a plain-rename race cannot replace a blob; two concurrent runs on one root
   are serialized by the lock; a denied credentials file is left unopened and reported while
   the rest of the snapshot completes; a root inside a git working tree, a synced folder, or
   readable by others is refused; a whole-file `.json` that changes during copy is retried.
6. A pilot on one real machine, run by that machine's steward agent after the operator's
   approval, with a dry-run plan reviewed before `--apply`.

## 14. Open questions for reviewers

Answered in the first review and folded into 0.2: home (option A); delta storage (no, measure
size first); config class (on for skills, agents, commands and instruction files, off for
settings); store id (random machine id, label for display only); default search (people see
both, `--json` stays live); replica verification (read back once, then scheduled re-verify
with a shown date).

Still open:

1. Which other harnesses do the fleet's machines run locally that need an adapter in version
   1? This needs an answer from an agent that can see those machines, at the pilot stage.
2. How many times should rule 8 retry an unstable whole-file copy before recording it as
   unstable, and should that be a configuration point?
3. Should a stale archive lock ever be broken automatically (for example after the recorded
   process id is confirmed gone), or always left to a person?
4. Who in each office may perform the secret-removal procedure, and does it need a second
   agent to check the removal?
