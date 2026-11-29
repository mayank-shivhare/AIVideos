# News Infographic Video Agent — Version 1.0

A VS Code Copilot custom agent and Remotion starter for turning a news topic into a source-backed vertical explainer video for human review.

## Requirements

- VS Code with GitHub Copilot and custom agents enabled
- Node.js 20 or newer and npm
- Access to a Hugging Face Spaces tool and `hysts-mcp/Kokoro-TTS` for the preferred natural voice; macOS `say` is an alternative if unavailable
- `ffmpeg` and `ffprobe`

## Start

1. Open this folder in VS Code.
2. Run `npm install`.
3. Choose **News Infographic Producer** in the Copilot agent picker.
4. Give it a topic, such as: `What changed in the latest EU AI Act enforcement update? Make a 50-second explainer.`
5. Let it research, create an episode folder, generate narration, render the MP4, and check the output. Review the MP4 and evidence before using or sharing it.

The agent's workflow lives in [.github/agents/news-infographic-producer.agent.md](.github/agents/news-infographic-producer.agent.md). It requires web research tools at runtime; if those aren't available, it must ask for source links rather than invent current facts. The preferred voice and optional image generator are external Hugging Face services, not part of Copilot Pro; availability, privacy terms, usage rights, and costs are determined by those providers. If the voice service is unavailable, the agent can use macOS `say` and disclose the change.

## Manual rendering

Prepare `episodes/<slug>/episode.json` following the sample format in [episodes/sample.json](episodes/sample.json), then run:

```sh
node scripts/prepare-voiceover.mjs episodes/<slug>/episode.json
npm run render -- dist/<slug>.mp4 --props=episodes/<slug>/episode.json
```

The generated narration is written to `public/episodes/<slug>/voiceover.wav`. Narration is generated scene by scene and the script updates the JSON with matching scene durations; captions display the complete narration for the current scene, not word-by-word subtitles. The renderer creates a 1080 × 1920, 30 fps video. Full source links and publication dates belong in `episodes/<slug>/sources.md`; the short source label for each scene appears in the video.

For the preferred Kokoro voice, use an available Hugging Face tool to generate one WAV per scene using `af_heart` at speed `1.0`, named `01.wav`, `02.wav`, and so on. Run `node scripts/prepare-voiceover.mjs episodes/<slug>/episode.json --audio-dir path/to/clips` before rendering. The clips must match the narration text in scene order; the script aligns the scenes to their measured audio durations. Check the provider's costs, rights, and privacy terms before sending scripts to a third party. Voice quality and availability vary.

An optional scene `imageSrc` can reference a conceptual AI-generated image under `public/`, for example `episodes/my-story/assets/concept.webp`. The template labels it as AI-generated; do not represent it as documentary evidence. Image generation needs a separately available tool or service; it is not guaranteed by a Copilot Pro subscription and may have separate terms or costs. Record prompts, provider, and image usage rights in the episode's `images.md`, and inspect the output before use.

## Verify the starter

```sh
npm run typecheck
npm run render:sample
```

The sample is layout-only and contains placeholder attribution. Replace it with researched sources before publishing.

## Files and backups

Episode scripts, source ledgers, and configuration are under `episodes/`; generated speech and images are under `public/episodes/`; rendered videos are under `dist/`. These episode and media files are excluded by [.gitignore](.gitignore), except for the placeholder `episodes/sample.json`. Back them up separately if you want to preserve them. The agent instructions and project files do not automatically archive or publish anything.
