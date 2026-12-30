# Releasing devdoor

Releases are published to npm by the `release` workflow, never from a laptop and never from an ordinary pull request.

## One-time setup (repository owner)

1. **npm environment.** In the repository's Settings > Environments, create an environment named `npm`, add yourself as a required reviewer, and limit it to the `main` branch and `v*` tags. Every publish then waits for your approval.
2. **Trusted publishing.** On npmjs.com, in the package's settings, add a trusted publisher: GitHub Actions, repository `novel-byte/devdoor`, workflow `release.yml`, environment `npm`. npm only offers this for a package that already exists, so the very first version may have to be published once by hand (`npm publish --access public` from a clean checkout of the release tag, after `npm ci && npm test`). Every later version goes through the workflow.
3. Once trusted publishing works, set the package's publishing access on npm to require trusted publishing (disallow tokens), so nobody can publish with a stolen token.

No npm token is stored in this repository.

## Each release

1. Make sure `main` is green, including the `packed-package` job.
2. Update `CHANGELOG.md`: move the "Unreleased" items under the new version and date.
3. Set the same version in `package.json` (`npm version <x.y.z> --no-git-tag-version`) and merge that in a pull request.
4. Optionally run the `release` workflow by hand with "Dry run" ticked to see exactly what would be published.
5. Create a GitHub release with the tag `v<x.y.z>` on `main`, using the changelog entry as the notes. Publishing the release starts the workflow, which checks that the tag matches `package.json`, runs the type check, unit tests and packed-package smoke test, waits for approval in the `npm` environment, then publishes with provenance.
6. Check the package page on npmjs.com shows the provenance badge linking to the workflow run.

## Versioning

devdoor follows [semantic versioning](https://semver.org). While it is below 1.0, a minor version (0.x.0) may change the public API or the security behavior, and the changelog says how; patch versions (0.x.y) don't.

## If a release is bad

Deprecate it with `npm deprecate devdoor@<version> "<reason>"` and publish a fixed version. Only unpublish within npm's 72-hour window, and only for a leaked secret or a broken package.
