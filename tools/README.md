# Tooling

The optional Node.js CLI installs Mint into documented host directories, manages local preferences and verifies Core updates from GitHub. The portable skill works independently. [CLI commands](../README.md#commands)

Run `npm test` to verify install and recovery behaviour, release integrity checks, notification fallback, and local parsing. To prepare a Core release asset, run `npm run release:asset -- mint-core.json` from the checkout. Upload it under that exact filename to the matching GitHub release. Generate the CLI archive with `npm pack`. The Core asset carries the package version and plain Markdown.

Keep the versions in `plugin.json`, `.claude-plugin/plugin.json`, `gemini-extension.json` and `package.json` aligned with each release tag. Stage the plugin files, then build the shared Claude and Gemini archive from the staged tree.

```sh
git archive --format=zip --mtime=2000-01-01T00:00:00Z -o mint.zip $(git write-tree) .claude-plugin/plugin.json gemini-extension.json plugin.json skills/mint LICENSE assets/mint-icon.png
```

Set the Claude marketplace entry’s URL to the new tag’s `mint.zip` download and set `sha256` to the digest of that exact archive. Commit the marketplace entry and upload the archive alongside the Core and CLI assets. Also upload the same ZIP under `win32.mint.zip`, `darwin.mint.zip` and `linux.mint.zip` so Gemini selects it when the release contains multiple assets. [Claude archive sources](https://code.claude.com/docs/en/plugins/marketplace-reference#archive-plugin-source) · [Gemini extension release format](https://geminicli.com/docs/extensions/releasing/)
