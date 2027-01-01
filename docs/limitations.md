# Known limitations

**Tested only in part**

- Tested on one computer (Windows 11, NVIDIA RTX 4060 Ti). Windows 10, AMD, Intel and computers without a graphics card are supported by design but untested.
- The connection to UEFN was tested with the running editor (Fortnite 44.10) in one small test project: Qwen4 wrote a Verse device, built it, placed and connected four devices, and the result worked in a play session with one player. Large projects and sessions with several players were not tested.
- UEFN, Fortnite and Qwen4 share the memory of the graphics card. Expect slower answers while a play session runs.
- Generated Verse code is checked with Epic's Verse language server from the UEFN installation, and can be built through the UEFN connection. A clean build does not prove that the logic is right: always play it before you publish. Without UEFN on the computer only a simpler check runs.
- The Browser Agent was tested with Chrome and Edge 159 on self-made test sites. The Firefox version is built from the same code but has never run in Firefox. Real websites differ a lot; some will not work.
- All 35 agents of the Fortnite team solved one small task each with Qwen4. The 14 agents that work in the editor did so with a stand-in for the UEFN editor and only read from it. See [compatibility](compatibility.md).
- The 3D Asset Studio was tested with the models listed in [3D Asset Studio](3d-asset-studio.md). The exported files were read back by Cubix, but not imported into Unreal Engine, UEFN, Unity or Godot.
- Craft Studio was tested with a small website, a small .NET program, a small code project, a new browser game and the source folder of a Godot application. Large commercial games and programs were not tested.
- The translations were not proofread by native speakers.

**By design or by technology**

- The installer is not code signed.
- The browser extension is not in the Chrome, Edge or Firefox stores. It is loaded in developer mode; Firefox forgets it after a restart until Mozilla has signed it.
- Craft Studio recreates from what it sees and writes its own code. It does not turn a program back into its source code, and packed or protected programs give little information.
- The check of Craft Studio finds script errors, missing files and differences in appearance. Whether a game is fun or a calculation is right, you have to judge yourself.
- The limits of the analysis engine are set by the engine and by Cubix. They are not a sandbox of Windows.
- Videos last up to 5 seconds. Video editing means cutting and converting, not changing content with AI.
- Descriptions of the bundled skills and agents are in English.
- Sound effects come from the music model and are less exact than from a specialized model.
- Old formats (.doc, .xls) and scanned PDFs without text are not read directly. Attach scans as images.
- Remote MCP servers that require an OAuth login are not supported; use a token in the headers.
- Chats are stored unencrypted in your Windows profile. Only credentials are encrypted.
- Agents work one after another, not at the same time. A task for a team takes several minutes.
- There is no web search. Skills that need research use `fetch_url` or the Browser Agent.
- Only one large model runs at a time. Images, music and video wait for Qwen4 and the other way round.
- Qwen4 can make mistakes, and strongly compressed versions make more. Check important results and generated code.
