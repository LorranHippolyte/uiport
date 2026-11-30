# Release procedure

Every release must use a reviewed commit on main and explicit maintainer approval for publication. The protected `release` environment is the final publishing gate; merging a pull request alone does not publish a package.
## Before the release

1. Confirm the npm account controlled by the maintainer, package name availability, 2FA and permissions. Do not infer the npm username from GitHub.
2. Verify `npm run check` and all CI jobs on the reviewed commit, including Windows/macOS and Node 22.14/24.
3. Prepare installation documentation and a dated changelog in a release pull request. Merge those changes when ready to publish; do not announce availability before the registry check succeeds.
4. Confirm the GitHub `release` environment requires Lorran's review; verify the protected tag/commit is on main and its package version matches the tag.
5. Configure npm trusted publishing for owner `LorranHippolyte`, repo `uiport`, workflow `publish.yml`, environment `release`. Permit direct `npm publish` if using the provided workflow. `repository.url` must match the repository.

The workflow uses Node 24, a compatible npm CLI, GitHub-hosted runners and `id-token: write`. No NPM_TOKEN is stored. Current npm trusted publishing requires npm >=11.5.1 and Node >=22.14; recheck the [official documentation](https://docs.npmjs.com/trusted-publishers/) before release. Provenance is expected from OIDC for this public repository.

The workflow publishes in two situations: a reviewed `v*` tag, or a manual run dispatched from that same tag. Both require the tag to be named `v` plus the version in `package.json`, and the commit to be on `main`. A manual run is a recovery path for a failed publication, not an alternative to the tag:

```sh
gh workflow run publish.yml --ref v<version> -f version=<version>
```

The `release` environment only admits a `v*` tag, so a manual run dispatched from a branch is refused before it reaches the registry. Both paths refuse to publish a version that already exists in the registry, and a registry check that fails for any other reason aborts the run instead of being treated as "not published yet". The `release` environment approval is the final gate in either path; the environment also allows an administrator to bypass it, so treat that approval as a maintainer decision rather than a technical lock.

## First-package bootstrap (historical)

The first release required a bootstrap, because trusted publisher settings normally need an existing package. For `0.1.0` the maintainer published a reviewed `0.0.0-bootstrap.0` package under the `bootstrap` dist-tag through a maintainer-controlled, 2FA-authenticated session, configured the trusted publisher, and then published `0.1.0` through the protected OIDC workflow.

That bootstrap is not an official release and did not have the same provenance guarantee. Current releases do not repeat it. The `bootstrap` dist-tag was removed on 2026-11-29; only `latest` remains, so `uiport@bootstrap` no longer resolves. Never silently replace an official release with a manual publish, create a long-lived automation token, or publish a different brand if the package name is taken.

## Verify and announce

Confirm the registry reports the intended version under `latest`, the expected maintainer and repository, and an attestation bound to the reviewed GitHub commit. Then exercise the version being released (for example, `npx uiport@0.1.5`) capture/serve/validate in a clean consumer directory, not only help. Create the corresponding GitHub release from the same tag. The launch kit was sent for 0.1.5; update it before the next release, and send community messages only with explicit authorization.

Each npm name/version pair is immutable after publication. Stop on mismatched version, failing checks or missing review; do not reuse a published version.
