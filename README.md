# Advanced Reasoning Controls

[简体中文](README.zh.md) · **v0.4.8** · `dsh-reasoning-controls` · Community build for DSH Desktop 0.4.0-rc.1

Edit reasoning levels and input modalities on the DSH Models card. Choose a reasoning mode for OpenAI GPT‑6.2 Sol or Astra and adjust the current effort from the conversation model menu.

## Installation

In DSH Desktop, add [`dsh-reasoning-controls`](https://www.npmjs.com/package/dsh-reasoning-controls) from npm or select the [prebuilt package](https://github.com/ltmroberthk915/dsh-reasoning-controls/releases/download/v0.4.8/dsh-reasoning-controls-0.4.8.tgz) in the plugin manager. In a DSH CLI profile run

```sh
dsh plugin add dsh-reasoning-controls@0.4.8
```

## Usage

1. Disable the former `dsh-openai-reasoning-controls`, Better Reasoning Effort and competing reasoning-mode extensions. Enable Advanced Reasoning Controls and check its status in My Plugins.
2. Under Settings → Models, edit a provider and expand an existing model. Auto-adapt can query the configured model directory. Review the proposed values in DSH’s native controls, edit them and save the provider card. Cancel discards the draft.
3. For official OpenAI streaming Responses routes declaring `gpt-6.2-sol` or `gpt-6.2-astra`, choose Inherit, Standard or Pro per model. Pro may increase latency and cost. Inherit leaves the mode unspecified. Select Inherit and save to remove a previous choice.
4. Open the conversation model menu and drag the slider at the bottom. The thumb pulls toward nearby levels as you drag. Keep moving to pull it free. Release to snap to that level and update the native effort row. You can also use Up or Down to reach the slider and Left or Right to adjust it. The blue-violet mosaic stays still when reduced motion is enabled. Disable the slider in Models settings. The previous package's slider preference and effort memory remain available as read-only fallbacks.

Offline previews with sample data

![Model card](https://raw.githubusercontent.com/ltmroberthk915/dsh-reasoning-controls/v0.4.8/docs/advanced-model-card.png)

![Conversation slider](https://raw.githubusercontent.com/ltmroberthk915/dsh-reasoning-controls/v0.4.8/docs/advanced-slider.png)

## Compatibility

For these two OpenAI models prefer low, medium, high, xhigh or max. Legacy minimal maps to low. Unsupported none, off and auto values are omitted so the endpoint chooses its default. In Pro mode, only effort-only SDK updates are folded into the top-level effort, with the final update winning. Standard and Inherit retain supported dynamic updates. This adapter leaves Chat Completions, Codex and third-party gateways alone. The host exposes no per-row slot or body hook yet. A local model-card integration and a temporary request-scoped fetch overlay bridge those gaps.

The plugin asks DSH Connection to authorize the owner for three local routes. Background capability fill, input autofill, default guard and User-Agent rewriting are off by default. Stored native capability settings survive deactivation. See the [model catalog](docs/supported-models.md) and [changes](CHANGELOG.md).

## Offline checks

With dependencies installed, run `npm run typecheck`, `npm test`, `npm run build` and `npm pack --ignore-scripts`. Set `DSH_WIRE_FIXTURE` to the desktop dsh directory containing node_modules. With an extracted fixture run `npm run test:desktop`. For an app.asar fixture run the two scripts in that command with the matching desktop Electron in Node mode. Optionally point `DSH_WIRE_PLUGIN` at a packed or installed lib/index.js. Tests use synthetic credentials, in-memory captures and loopback. They verify serialization and authorization. Live provider acceptance depends on the account and model.

## Credits

An independent fork of [HaoyueQin / Better Reasoning Effort v0.5.4](https://github.com/HaoyueQin/dsh-better-reasoning-effort/tree/2d68b65cc641cd85e95384c859a2bc3de23d9e08), incorporating the [v0.5.6](https://github.com/HaoyueQin/dsh-better-reasoning-effort/tree/5bd8a31f481ddd0fbfbf4b8fb3e0e67577ceca6a) knowledge base and native level editing. Slider adapted from [HanaAyane / dsh-reasoning-effort](https://github.com/HanaAyane/dsh-reasoning-effort). [MIT license](LICENSE). Community-maintained and unaffiliated with DeepSeek and OpenAI.
