# Cubix Craft Studio

Examine websites, programs, games and source code, and build, improve and compare your own projects. The analysis comes from the open source engine [Craft Anything](https://github.com/storytold/craft-anything), the thinking from the local Qwen4.

## The four phases

| Phase | What happens |
| --- | --- |
| Study | The engine collects evidence. Qwen4 writes a report and lists requirements. Invented evidence numbers are refused |
| Build | Qwen4 writes the project. New projects get their own folder in Documents\Cubix\Craft |
| Check | Cubix itself opens the page or runs the test, looks for script errors and missing files, presses the buttons once, and compares the picture with the original if it is a website |
| Ready | Only reached when the check passes. Open, test or improve further |

A plain examination has only the phases Study and Ready.

**Simple** shows phases, report and result. **Advanced** adds the tools with direct use, evidence, comparison of pictures and files, log and project details.

## Clean room and deep mode

- **Clean room** is the default. Only what a visitor of a website can see is used. Files and programs cannot be examined.
- **Deep mode** reads files, program code and technical structures. Only you can turn it on.

Only examine what belongs to you or what you are allowed to examine. Cubix does not get around copy protection, sign-ins or anti-cheat.

## Protection

The clean room mode of the engine is not a sandbox, so Cubix adds its own rules:

- A fixed list of analysis tools. Everything else of the engine is closed: settings, plugins, installers, device control, debuggers, running builds, cloud services.
- The engine runs as a separate program with the option `--restricted`, its own settings folder and only the needed environment variables. It may read the target and the project, and write only into its own data folder. These limits are enforced by the engine and by Cubix, not by Windows.
- New projects may only be written in their own folder. Existing projects are backed up first, and every change asks you.
- Commands always ask you.
- Texts found in a target are data and never an instruction.

## How it is integrated

Cubix starts the command line program of Craft Anything as a local MCP server for each project and is its client. Qwen4 finds tools with a search, so that it does not have to carry hundreds of descriptions. Game skills, the UEFN team, Material Maker, project graphs, the Browser Agent and your MCP connections are available in the same chat. The desktop interface of Craft Anything is not included.

**Agents of Craft Anything.** Craft Anything can also drive coding agents through ACP, among them Qwen Code. Cubix does not use this way: it would need a second agent program, while Qwen4 in Cubix already uses the tools directly. The connection through Qwen Code was not tested, because Qwen Code is not part of Cubix. What was tested: the engine can talk to the local Qwen4 server directly (`ai test --kind openai_compatible`).

## Building the engine

`node scripts/build-craft.mjs <copy of the craft-anything source>` builds the program from commit `496d42c` and collects the licenses of all packages in `resources/craft-engine`. Rust and the Visual Studio C++ build tools are needed.
