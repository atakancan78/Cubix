# Architecture

```text
Interface (React, sandboxed)            src/renderer
  | typed channel, one entry point      src/shared/api.ts, src/preload
Main process (Electron, TypeScript)     src/main
  |- core/assistant     chat and agent loop, permissions, delegation
  |- core/llm           llama.cpp server, streaming, idle unloading
  |- core/tools         built-in tools
  |- core/mcp           MCP client
  |- core/media         images, video, music, transcription
  |- core/db            SQLite with full-text search
  |- core/downloader    resumable downloads, checksums
  |- services           hardware plan, components, files, uninstall
  |- studio             skills, agents, materials, graphs, UEFN guard
  |- browser            connection to the browser extension, browser tools, permissions
  |- craft              Craft Studio: analysis engine, projects, checks
  |- models             3D Asset Studio: engine, versions, checks, textures, exports
Browser extension                       browser-extension
Engines as separate processes
  llama.cpp, stable-diffusion.cpp, whisper.cpp, acestep.cpp, sherpa-onnx, FFmpeg, Material Maker, Python with Graphify, Craft Anything, GeoMeshy
```

## Decisions

- **Electron**: one language for interface and logic, mature installer and updates, MCP SDK in TypeScript. Costs about 150 MB, little next to the models.
- **llama.cpp**: runs Qwen4 split between graphics card and main memory, supports CUDA, Vulkan and processor, needs no Python.
- **Native engines in separate processes**: a crash does not take the app down, memory is really freed, each engine can be updated on its own.
- **Catalog** (`resources/catalog.json`): each component is pinned to a version with address, size and SHA-256. An update is a change to this file.
- **One gate for the graphics card**: large models never load at the same time.
- **Native Messaging for the browser**: the official way, no open network port, and the browser itself only lets the Cubix extension start the helper program.
- **Craft Anything as an MCP server**: the engine stays complete and separate, and Cubix checks every call against a fixed list.
- **SQLite**: one file, full-text search, no server.
- **English source texts as keys**: a missing translation falls back to English. Add a language in `src/shared/i18n.ts` and `src/shared/locales`.

## Tests

`npm test` runs the unit tests without models. `tests/e2e` contains runs against the real app with real models; the usage is at the top of each file.
