# Browser Workspaces

Each browser receives a random, HttpOnly, SameSite=Strict cookie valid for one year.
Its full SHA-256 digest owns a workspace in `.gb/<short-random-id>/` (ignored by Git).
Short folder IDs are not credentials; every request still requires the original cookie.
Keep the same browser profile and site address to recover the workspace after a restart.
Clearing cookies or using private browsing loses automatic access; the files are not
automatically deleted. Data stays on the hosting machine, not on the visitor's computer.

`sessionApi.ts` checks local access before dispatching to `browserSessions.ts`.
Each workspace has its own `createWorkspaceApi` state, task supervisor, active native
space, connectivity library, imports, caches and dissection files. Stop and Delete all
operate on that workspace only. An idle runtime is closed after 30 minutes without
requests or jobs; its files remain available. At most 16 runtimes are resident.

Allen resources and BraDiPho references are shared read-only. Visitor commands cannot
prepare closures in reference folders. Legacy `registration/imports`, connectivity and
`Mesh` data are preserved, but never assigned automatically to a visitor. An administrator
must explicitly migrate old data to its owner's workspace, with the server stopped.

The Vite file server denies direct access to private data directories. API responses
are non-cacheable and vary by cookie. Workspace ownership never comes from a URL,
image name, native-space ID or a caller-provided filesystem path.

Development mode remains local-only. Public testing uses the explicit protected HTTPS mode
described below. Per-user disk quotas and untrusted file processing isolation remain limitations.
A stolen cookie grants
access to its workspace. Tabs within the same browser profile intentionally share it.

Synthetic isolation tests (no image import or registration):

```bash
node --test tests/browser-sessions.test.mjs tests/connectivity-subject-lifecycle.test.mjs
```

## Shared Compute Queue and Disk Reserve

Batch processes share one FIFO slot by default, with at most two waiting processes per
session. Waiting jobs display their queue position; their execution watchdog starts only
when Python starts. Stop removes that session's waiting jobs and terminates its running
process trees, never another visitor's. The persistent interactive region picker is
excluded from this queue and uses one thread. Viewing prepared data needs no compute slot.
The queue is in memory: waiting jobs are not resumed automatically after a server restart.

Defaults adapt to the host, without hard-coded workstation paths. On the current 32 GiB,
16-logical-CPU test machine: one batch slot, eight threads per batch process and a 20 GiB
free-disk reserve. Override these environment variables before starting the server:

| Variable | Default |
| --- | --- |
| `GAMEBRAIN_COMPUTE_SLOTS` | 1 |
| `GAMEBRAIN_WAITING_PER_SESSION` | 2 |
| `GAMEBRAIN_JOB_THREADS` | Half the logical CPUs, capped at 8 |
| `GAMEBRAIN_MIN_FREE_GIB` | 20 for hosts with at least 24 GiB RAM, otherwise 10 |

New uploads reserve their declared size together, so concurrent transfers cannot each
claim the same free space. Chunked transfers are also checked. Free space is rechecked
at dequeue, during uploads and every second during batch jobs. Low disk stops the affected
transfer/job with a diagnostic; existing data is not automatically deleted. Deletion and
reading prepared assets remain available. This is a best-effort guard on the project
filesystem, not an OS quota: expansion size is unknown, external programs may write to
the disk, and bytes can be written between checks. No RAM limit or per-session storage
quota is implied. Reassess the slot/thread/reserve settings on the production server.

## Local Production Server

From `web`, `pnpm run build` compiles the browser interface to `dist` and the Node server
to `server-dist/production.js`. `pnpm start` runs that compiled server without Vite at
runtime. Stop development mode first. Both modes use `createApplicationApi` and the same
workspace storage, queue and security checks. Rebuild after code changes in production.
No additional runtime dependency or Docker installation is needed for this stage.

Production binds to loopback only. `--port` or `PORT` can change its port; direct public
binding is rejected. All routes verify the configured Host/Origin boundary. Static serving
is restricted to `dist/index.html`, `assets`, `atlas` and the favicon, with realpath checks,
streaming and byte ranges. Private files, source files, Vite paths and unknown API routes
never fall back to HTML. Sessions and API responses remain private and non-cacheable.
The content security policy permits WebAssembly decoders without general JavaScript
`unsafe-eval`, plus the exact existing Drei studio-lighting HDR URL and its GitHub redirect.
Other remote connections are blocked; verify this allowance when updating Drei assets.
Local `blob:` fetches are permitted for GLB embedded textures decoded by Three.js
ImageBitmapLoader. `img-src blob:` alone is insufficient because that loader uses fetch.

`registration/sessions/.server.lock` prevents simultaneous development/production servers
from sharing mutable data. Ctrl+C/SIGTERM stops session jobs before releasing the lock.
After an abrupt crash the lock is intentionally retained: confirm that its recorded PID
and any remaining GameBrain jobs have stopped before removing only that lock file.
Never remove it to bypass a live server. Do not tunnel development mode or the unprotected
local production mode; use `start:public` instead.

## Password-Protected Local Access

After building and stopping the current server, run `pnpm run start:protected` in `web`.
Enter and confirm a shared password of 16 to 512 characters (input is hidden). It is
not saved to disk or placed in command arguments. Set `GAMEBRAIN_ACCESS_PASSWORD`
instead for unattended operation, using a private service configuration, never Git.
The production entry point removes it from the environment before launching Python jobs.
`pnpm start` without that variable remains unprotected, local-only development testing.
Vite development mode does not implement this access gate.

The gate covers every application, asset and API request before workspace creation.
Only the sign-in form is public. Password verification uses salted scrypt and a
constant-time comparison. Random 256-bit access tokens are stored in memory, expire
after 12 hours and are invalidated by server restart. At most 1024 logins are retained,
with at most two simultaneous password verifications and ten sign-in submissions per
15 minutes across the server. This conservative shared budget can temporarily block
all new visitors; forwarded IP headers cannot bypass it. Existing logins still work.

Use Session > Sign out to revoke the current access token. This does not clear the
separate workspace cookie, delete files or stop ongoing calculations. Signing in again
in the same browser recovers the workspace. A copied access token remains a credential;
sharing a password is not individual identity or account management.

Access cookies are HttpOnly, SameSite=Strict, host-only and not readable by JavaScript.
Protected assets are private/no-store. Host/Origin checks and loopback binding remain
unchanged in local mode, where cookies cannot require HTTPS. Public mode uses the stronger
cookie and proxy policy below. This is not a full security review or a file-processing sandbox.

## Temporary HTTPS Sharing

Install the official `cloudflared` executable, then run `pnpm run build` and
`pnpm run start:public` from `web`, with the previous server stopped. The launcher checks
for cloudflared and existing server locks, asks for a password without displaying it,
and opens a temporary Quick Tunnel. A reserved loopback port initially responds only 503.
The actual app starts only after the HTTPS hostname is known, with that exact origin pinned
and a mandatory valid password. An invalid/missing secret or origin prevents startup.
No router port, firewall exception, Cloudflare account or domain is needed for this test mode.
`GAMEBRAIN_CLOUDFLARED` can select an explicit executable path; the launcher never downloads
or updates executables automatically and does not inherit named-tunnel token configuration.

The public listener still binds only to loopback. It requires the exact configured Host,
`X-Forwarded-Proto: https`, and matching Origin when present; cross-site requests are denied.
Only a loopback proxy is trusted, not arbitrary caller-supplied Forwarded/Host/IP headers.
The same boundary is passed explicitly into the API; Vite's local policy stays unchanged.
Public access/workspace cookies use separate `__Host-` names with Secure, HttpOnly,
SameSite=Strict, Path=/ and no Domain. HTTP to the backend without the expected proxy context
is rejected, even with a valid cookie. HSTS is sent without includeSubDomains or preload.
The tunnel process never receives the shared password. Python jobs do not inherit it either.

Ctrl+C cuts off the tunnel first, then asks the app to stop jobs and release its locks.
A tunnel failure shuts down the app; an app failure stops the tunnel. A lost launcher IPC
connection asks the app to shut down as well. After a force-kill or power failure, inspect
remaining processes and locks; do not assume normal shutdown completed.

For a separately managed HTTPS reverse proxy, use the compiled server with `--public` and
`GAMEBRAIN_PUBLIC_ORIGIN=https://your-exact-hostname` plus `GAMEBRAIN_ACCESS_PASSWORD`.
The proxy must preserve the Host and overwrite X-Forwarded-Proto from the actual transport.
Do not bind Node publicly, rewrite Host to localhost, or trust forwarding headers from the Internet.

### Limits

- Quick Tunnels are for tests, not guaranteed uptime: up to 200 in-flight requests, no SSE,
  and a new hostname on each launch. Current progress uses polling, not SSE.
- Cookies belong to an origin. Different public URLs and the local URL have separate workspaces;
  old files are retained, not transferred automatically to whoever gets the next URL. A named
  tunnel with a stable hostname is preferable once testers need persistent access.
- Cloudflare's Free/Pro request-body limit is 100 MB. Current imports send each file as one
  request, so large OBJ/tractogram/NIfTI/GLB uploads may receive HTTP 413. Chunked/resumable
  uploads are not implemented here. Proxy timeouts and the host's upload bandwidth also apply.
- The computer must remain powered on and awake. Cloudflare terminates public TLS and relays
  the traffic; do not upload sensitive identifiable data during these infrastructure tests.
- Shared-password access is not individual identity. This does not add process sandboxing,
  per-user disk quotas, backups or protection against a malicious authorized uploader.

References: [Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/),
[origin parameters](https://developers.cloudflare.com/tunnel/reference/origin-parameters/),
[upload limits](https://developers.cloudflare.com/network/maximum-upload-size/).

## Short Windows Paths and Existing Data

At startup, under the exclusive server locks, old `registration/sessions/<digest>`
folders move atomically to `.gb/<short-id>`. Long native-space and modality directory
names are compacted too. Original display names, cookie digests, logical IDs, active
space pointers and browser settings remain valid. Image/mesh/transform files are not
converted or recalculated. Receipts precede renames, and original `space.json` metadata
is retained beside each migrated space. Interrupted moves resume at startup; conflicts
stop startup without overwriting or merging directories. These are same-volume renames;
cross-volume relocation must be performed separately, with the server stopped.

Windows workspaces use a maximum 70-character session root. Scientific output directory
arguments are checked against 160 characters and input/output file arguments against 220,
leaving room for ANTs temporary folders and generated filenames. New technical IDs do not
include image names. Mesh bundle names that exceed the input path budget are rejected
before upload; OBJ/MTL/texture associations and original filenames are not silently changed.
No registry change, junction alias or global long-path assumption is required.

If the checkout is too deep, set `GAMEBRAIN_DATA_DIR` to a short private directory outside
the source repository, on the same volume for automatic relocation. Its real path must
not contain symlinks/junctions. The data volume is used for free-space checks. Storage
also has its own exclusive lock, so another checkout cannot write to it concurrently.
Keep the same setting on subsequent starts. The original, pre-session global imports
remain untouched and are not assigned automatically to visitors.
