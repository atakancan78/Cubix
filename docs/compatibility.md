# The integrated projects and Qwen4

Six projects are part of Cubix. Most of them were written for other, cloud-based coding assistants. This page says what runs on the local Qwen4 model, how it was adapted and what is missing. Cubix itself contacts no AI cloud service, needs no key and starts no other assistant.

## How a text written for another assistant runs on Qwen4

| Layer | What it does | Where |
| --- | --- | --- |
| Agents | One loop for all: an agent is a text, a set of tools and a task. `delegate` starts it and returns its report. | `src/main/core/assistant.ts` |
| Tool translation | Calls by the original names are carried out with the tools of Cubix: Read, Write, Edit, MultiEdit, LS, Glob, Grep, Bash, PowerShell, WebFetch, Task, Agent, Skill, SlashCommand, TodoWrite and `mcp__server__tool`. The others (AskUserQuestion, WebSearch, ToolSearch, plan mode, NotebookEdit, background tasks) answer with what to do instead. | `src/main/core/translate.ts` |
| Permissions | A translated call goes through the same rules, questions and agent limits as any other call. | `src/main/core/assistant.ts` |
| Paths and scripts | Folders of the original installation and the path of the knowledge collection point to the folders of Cubix. A helper script runs from the pack if the project has no copy. | `src/main/studio/packs.ts` |
| Helper scripts that are left out | A call is answered with the matching way in Cubix, for example `verse_check.py` runs `verse_compile`. | `src/main/core/translate.ts` |
| Hooks | `repeat_guard` and `claim_guard` are rebuilt: a call that fails three times in the same way is stopped, and an answer that names files which do not exist goes back once. `path_guard`, `mcp_heavy_guard`, `editor_lock` and `mcp_readonly_allow` are covered by the folder rules and the UEFN guard. | `translate.ts`, `uefn.ts` |
| Graphify and models | The package Graphify uses to reach a cloud model is replaced by a small client that only accepts the address of the running Qwen4 on this computer. | `resources/gamedev/cubix_graph.py` |

Tests: `tests/translate.test.ts`, `tests/packs.test.ts`, `tests/assistant.test.ts`, and with the real model `tests/e2e/packs-qwen.ts` and `tests/e2e/craft.ts`. The first one runs with every connection that leaves the computer blocked and without any variable of a cloud service in the environment.

## What runs on Qwen4

| Project | Part | State | Evidence |
| --- | --- | --- | --- |
| Awesome GameDev Agent Skills | 82 skills as instructions | complete | loaded and applied in live tasks; only a few were applied one by one |
| | Skills for the Unity, Unreal and Roblox editors | not tested | the texts are available, the editors were not used |
| Material Maker | templates, node graphs, parameters, export | complete | Qwen4 built materials and handed them to a project |
| | node editor and 3D painting | partly | open in the window of Material Maker and are used by hand |
| UEFN Dream Bot Team | 21 agents for planning, code, review, documents and knowledge | complete | one task each with Qwen4 |
| | 14 editor agents | partly | one reading task each with a stand-in for the editor |
| | 37 helper scripts | complete | all start, only some were checked with real content |
| | agent console, dream router, telemetry, scheduled tasks | not integrated | they control sessions of another program |
| Graphify | graph, questions, export, documents read by Qwen4 | complete | Qwen4 answered from the graph |
| Craft Anything | analysis tools through its MCP server, four phases | complete | website, program, game project, new game |
| | its own AI commands and desktop window | not integrated | Cubix and Qwen4 do this work |
| GeoMeshy | modelling tools through its MCP server | complete | see [3D Asset Studio](3d-asset-studio.md) |
| | its studio window | not integrated by default | the 3D Asset Studio of Cubix takes its place |

Nothing needs another assistant at run time.
