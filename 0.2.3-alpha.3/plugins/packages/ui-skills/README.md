# Skills

Skills is an optional central plugin for the official DSH 0.2.3-alpha.3 Profile. Build it from the project root with `pnpm --dir plugins --filter dsh-plugin-ui-skills run pack`, then install its archive through DSH's native plugin manager or add the package to the Profile and mount the published Cordis entry:

```yaml
- insert:
    - id: skill-marketplace
      name: dsh-plugin-ui-skills
      config:
        storageBackend: postgres
```

The default bundle mounts the same central entry. Select the database's official storage backend in `storageBackend` when the Profile has multiple backends. Skill installation resolves `node` on the authenticated account's execution machine. Use `nodeExecutable` to select a specific absolute Linux path on that machine.

## Ownership and permissions

The central Profile owns the browser assets, shared catalogue, ZIP archives, icons, publication data, installation receipts and usage events. Approved, enabled accounts with `feature.skills` can browse, preview and publish skills in the shared catalogue. The server records the authenticated account as the publisher. Installing a skill additionally requires a ready personal workspace, after which the account can use it in any of its own workspaces. Publication and browsing remain available when the execution service is unavailable.

The central HTTP handler verifies the login with `userAuth.resolveManagementRequest` and checks the session on protected actions. The browser sends the release ID with the fixed personal scope. The server derives the execution account from the authenticated session.

The publisher and administrators with skill publication access can remove a release from the public catalogue. Its archives and installation receipts remain available for existing personal copies. A removed archive stays unlisted when the same release is uploaded again.

## Personal execution

The market opens a short-lived account scope through `platform.workspaceExecution.v1.openScope`. The official SSH subprocess provider writes the already-validated bundle to the account's `$HOME/.dsh/skills`. It stages files outside the discovery directory and moves the complete bundle into place. The central service records a receipt after a successful file write. A retry verifies an existing identical bundle and reuses the receipt.

The personal management pane lists completed installations for the authenticated account. There is currently no published account-scoped source for independently imported or project skills. The management API resolves receipt ownership and opens the matching account scope. Preview reads the private copy through the SSH filesystem. Disabling moves its entire directory out of discovery and filters the receipt from the central Skill Registry. Enabling restores that copy. Uninstall removes that copy and retains the public package and its download count. Uninstall verifies the original `SKILL.md`, owned directories, and packaged paths. Edited or missing packaged resources can be removed with the copy. Lifecycle commands can resume after an interrupted filesystem change.

File count and size describe the validated files written for the current installation. The date is the installation completion date. The store cards display public download totals. Personal usage starts with the per-installation ledger in this version. A successful native model tool load or committed explicit skill invocation is matched to the actual account copy and deduplicated by its event identity. Existing public totals provide no per-account history. The Host checks the current enabled state immediately. An already open stock DSH slash suggestion menu may need a page refresh to refill its cached suggestions.

