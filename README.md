<p align="center"><img src="resources/icon.png" width="112" alt=""></p>
<h1 align="center">Cubix</h1>
<p align="center">A free AI desktop app for Windows that runs on your own computer.<br><a href="README.de.md">Deutsch</a></p>
<p align="center">
  <a href="https://github.com/atakancan78/Cubix/releases/latest"><img src="https://img.shields.io/github/v/release/atakancan78/Cubix?label=release" alt="release"></a>
  <a href="https://github.com/atakancan78/Cubix/actions/workflows/ci.yml"><img src="https://github.com/atakancan78/Cubix/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4" alt="Windows 10, 11">
</p>
<p align="center"><a href="https://github.com/atakancan78/Cubix/releases/latest"><b>Download Cubix for Windows</b></a></p>
<p align="center"><a href="https://www.paypal.biz/JDCOKE1978"><img src="https://img.shields.io/badge/%E2%9D%A4_Support_Cubix-PayPal-e25575?style=for-the-badge&logo=paypal&logoColor=white" alt="❤ Support Cubix"></a><br>Do you want more updates and want to support me? Please donate for the work I have put into Cubix. Thank you!</p>

Install Cubix, start it, and it downloads and sets up everything else itself: the language model Qwen4-35B-A3B, the inference engines and, if you want them, the models for images, video, music and speech. After that it works without the internet.

It is free for everyone: no account, no subscription, no usage limits.

![Chat with the local model](docs/images/chat.png)

| 3D Asset Studio | Agents |
| --- | --- |
| ![3D Asset Studio](docs/images/3d-studio.png) | ![Agents](docs/images/agents.png) |

## What it does

| Area | Functions |
| --- | --- |
| Chat | Parallel chats, search, projects, long-term memory, files (PDF, Word, Excel, text, code, images), long documents |
| Agent | Plans tasks, reads and edits files, runs commands, checks results. Asks before every change |
| Images | Text to image, image to image, editing |
| Video | Text to video, image to video, trimming, scaling, format and sound editing |
| Music | Songs with or without vocals, instrumental, export as MP3, WAV, FLAC and OGG |
| Voice | Dictation, spoken conversation, reading aloud, transcription and summaries of recordings |
| Connections | Local and remote MCP servers with a permission for each tool |
| Browser Agent | Operates Chrome and Edge through its own extension: forms, research, several tabs. Asks before anything is sent. Firefox is prepared but untested |
| Craft Studio | Examines websites, programs, games and code, builds and improves projects and checks the result |
| Game Development Studio | 207 skills, 35 specialist agents, UEFN connection, Material Maker, project graphs, code reviews |
| 3D Asset Studio | Builds 3D models from a description, looks at them and improves them, exports for Unreal Engine, Unity and Godot |

The interface is available in English, German, Spanish, French, Italian, Portuguese, Chinese and Japanese.

## Requirements

Windows 10 or 11 (64-bit), at least 16 GB of memory and 30 GB of free disk space. Recommended: 32 GB of memory and an NVIDIA card with 8 GB or more. Cubix picks the model version that fits your hardware. [Details](docs/hardware.md)

## Installation

1. Download `Cubix-Setup-x.y.z.exe` from the [latest release](https://github.com/atakancan78/Cubix/releases/latest).
2. Run it. The installer is not code signed yet, so Windows SmartScreen shows a warning: choose **More info**, then **Run anyway**.
3. Pick the features you want on the first start. You can close Cubix during the download, it resumes later.

More in the [installation guide](docs/installation.md).

## Privacy

Chats, files and generated media stay on your computer. There is no telemetry and no account. Cubix uses the internet only for downloading models, checking for updates (off until you turn it on), web pages you or the agent open, and connections you add. Those are marked in the interface. [Details](docs/security-and-privacy.md)

## Documentation

- [Installation, updates, removal](docs/installation.md)
- [All functions](docs/features.md)
- [Game Development Studio](docs/game-studio.md)
- [Browser Agent](docs/browser-agent.md)
- [Craft Studio](docs/craft-studio.md)
- [3D Asset Studio](docs/3d-asset-studio.md)
- [The integrated projects and Qwen4](docs/compatibility.md)
- [Hardware](docs/hardware.md)
- [Known limitations](docs/limitations.md)
- [Architecture](docs/architecture.md)
- [Security and privacy](docs/security-and-privacy.md)
- [Contributing](CONTRIBUTING.md)

## Build it yourself

You need Node.js 24 or newer on Windows.

```powershell
npm ci
npm run typecheck
npm test
npm run dev
npm run dist
```

`npm run dist` writes the installer to `dist`. The engines of Craft Studio and the 3D Asset Studio are built separately, see [Craft Studio](docs/craft-studio.md) and [3D Asset Studio](docs/3d-asset-studio.md).

## ❤️ Support Cubix

I build Cubix in my own time and give it away for free. If you would like to see more updates and want to support me, please donate for the work I have done. Every contribution helps to improve Cubix. Donations are voluntary: all functions and updates stay free for everyone.

<a href="https://www.paypal.biz/JDCOKE1978"><img src="https://img.shields.io/badge/%E2%9D%A4_Support_Cubix-PayPal-e25575?style=for-the-badge&logo=paypal&logoColor=white" alt="❤ Support Cubix"></a>

Bug reports and ideas are welcome in the [issues](https://github.com/atakancan78/Cubix/issues).

## License

Cubix is released under the [MIT License](LICENSE). Models, engines and bundled projects have their own licences, listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Cubix is an independent project and not affiliated with Alibaba, Epic Games or the authors of the included projects.
