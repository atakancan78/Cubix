# Cubix Game Development Studio

Four open source projects work together with Qwen4: Awesome GameDev Agent Skills, UEFN Dream Bot Team, Material Maker and Graphify. No cloud service is involved.

## How a task runs

Describe the goal under **Agents** and choose a project. The studio lead gets the skills that match your task, makes a plan, calls in specialists one after another, builds materials, uses the project graph and the UEFN connection, has the result reviewed and reports what is finished and what you still have to do in the editor. You confirm every change.

## Verse

Small models tend to invent device names. Cubix therefore uses Epic's official API files, which UEFN stores on your computer when it opens a project. Agents look up devices, members and signatures there, and every Verse file they write is checked for invented names and for syntax of other languages; mistakes go straight back to the agent. The files are read locally and are not part of Cubix.

If UEFN is installed, Cubix also runs Epic's own Verse language server, the one that comes with UEFN's extension for VS Code. After every written Verse file it analyses all Verse files of the project and passes compiler errors with file and line back to the agent. You can start the same check yourself under Code analysis and reviews, Check Verse code. It works on a temporary copy, so your project is not touched. It does not know assets that were added since the project was last opened in UEFN, and only a build in the UEFN editor is final.

## Areas

1. **Agents**: studio lead, 35 agents of the UEFN team and your own.
2. **Skills**: 207 guides and workflows for Godot, Unity, Unreal, UEFN, Roblox, web and engine-neutral topics. Search, switch off, view, change, create.
3. **Unreal Engine and UEFN**: connection to the MCP server of the running editor, team documents for a project.
4. **Fortnite Development**: the workflows from specification to delivery, and single tasks such as titles or economy.
5. **3D Asset Studio**: Qwen4 builds and improves 3D models, see [3D Asset Studio](3d-asset-studio.md).
6. **Material Maker**: describe a material, use one of 45 templates, or open the node editor or 3D painting.
7. **Textures and materials**: library with preview, parameters and export for Unreal, Unity, Godot and Blender.
8. **Project analysis**: knowledge graph with questions. It updates itself when files change. **Read documents with Qwen4** adds the concepts from texts. The graph can be exported for Obsidian, as a wiki and as GraphML.
9. **MCP connections**
10. **Project management**: add folders, create Godot and web projects.
11. **Code analysis and reviews**

## How the parts are integrated

| Project | Used as | Changes |
| --- | --- | --- |
| Awesome GameDev Agent Skills (Apache-2.0) | Texts shipped with Cubix | none, 82 skills |
| UEFN Dream Bot Team (MIT) | Texts, catalogs and 37 offline scripts | A translation layer maps the tools, paths and scripts of the original to those of Cubix, see [compatibility](compatibility.md). Scripts that start programs or use the network, Agent Console and Dream Router are left out |
| Material Maker 1.8 (MIT) | Official release, separate process | A small start-up script next to the program works around a crash of command line exports |
| Graphify (Apache-2.0) | Python package, separate process | An adapter adds Verse and lets the local Qwen4 read the documents. The AGPL-licensed Pascal parser is left out |

## Limits

- New UEFN, Unreal and Unity projects are created in their editors. Only the UEFN editor compiles Verse.
- Reading calls of the UEFN editor run without a question, changes ask, calls known to crash the editor are blocked.
- UEFN cannot run Python material scripts; import the textures in the Content Browser.
- Node editing and 3D painting run in Material Maker's own window.
- Agents run one after another, because one computer runs one large model.
