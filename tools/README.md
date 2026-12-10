# Tooling

The optional Node.js CLI installs Mint into documented host directories, manages local preferences and verifies Core updates from GitHub. The portable skill works independently. [CLI commands](../README.md#commands)

Run `npm test` to verify install and recovery behaviour, release integrity checks, notification fallback, and local parsing. To prepare a Core release asset, run `npm run release:asset -- mint-core.json` from the checkout. Upload it under that exact filename to the matching GitHub release. Generate the CLI archive with `npm pack`. The Core asset carries the package version and plain Markdown.
