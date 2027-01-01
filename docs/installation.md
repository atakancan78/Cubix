# Installation, updates, removal

## Install

Run `Cubix-Setup-x.y.z.exe`. The installer uses the language of Windows, installs for the current user and needs no administrator rights. The installer is not code signed yet. Windows SmartScreen therefore shows a warning: choose **More info**, then **Run anyway**.

## First start

Cubix detects memory, graphics card and free space, selects matching versions and shows the size of every feature. Chat with Qwen4 is always included, everything else is optional and can be added later under **Settings → Models**.

- Models go to `CubixData` in your user folder, or to the internal drive with the most free space if the system drive is too small. You can change the location before the download.
- Every file is checked against its SHA-256 checksum. Interrupted downloads resume, damaged files are loaded again.
- Qwen4 starts by itself when the download is complete.

## Updates

With the update check, Cubix looks on GitHub for a new version at startup, downloads it in the background and installs it when you agree. The check is off until you turn it on under **Settings → About**. Models are not downloaded again.

## Remove

**Windows Settings → Apps → Cubix → Uninstall.** The wizard offers two options, both off at first:

- Downloaded AI models and engines
- Chats, projects, memory and settings

Only files that Cubix downloaded itself are deleted. Images, videos, music and materials in `Documents\Cubix` always stay.

For administrators: `"Uninstall Cubix.exe" /S /DELETEMODELS /DELETEDATA` runs without a window. Without the two switches a silent removal keeps the data.

## If something does not work

| Problem | Solution |
| --- | --- |
| Not enough space | Choose another location in the setup, or fewer features |
| Qwen4 does not start | **Settings → Models → Verify**, update the graphics driver, close programs that use a lot of memory |
| Answers are slow | See [Hardware](hardware.md). Reduce the context size or the thinking effort |
| Garbled answers on an AMD or Intel card | Update the driver. This is a known problem of some Vulkan drivers |
