# Cubix 3D Asset Studio

Game Studio > 3D Asset Studio. Describe a model, and Qwen4 builds it with the engine [GeoMeshy](https://github.com/LucasLuchetta/GeoMeshy) 0.2.3 (MIT). Qwen4 writes a script, the engine builds the geometry and returns pictures and measurements, Qwen4 looks at them, repairs what is wrong and builds again. Everything runs on your computer.

## What you can do

- Create props, vehicles, buildings, creatures, characters and landscapes from a description or from a picture.
- Open a GLB, OBJ or STL file (up to 150,000 triangles) and have it improved.
- Turn, zoom and move the model, look from fixed sides, show the wireframe, play animations.
- Click a part and change only that part.
- Go back to every version, or compare two versions side by side.
- Put materials from Material Maker on single parts.
- Export GLB, glTF, OBJ and STL, or files prepared for Godot, Unity and Unreal Engine, also straight into a game project.
- In other agent chats: `model_order` starts a model, `model_to_project` takes it into the project.

## How it works

| Step | Who | What |
| --- | --- | --- |
| 1 | Qwen4 | plans parts and sizes, looks up functions with the discovery tools of the engine |
| 2 | Qwen4 | writes the script (`.rhai`) |
| 3 | GeoMeshy | builds GLB, OBJ, STL, a picture from several sides and a report; the result becomes a version |
| 4 | Cubix | measures whether parts hang in the air and adds that to the report |
| 5 | Qwen4 | looks at the picture, names weaknesses, changes the script, builds again |
| 6 | Cubix | `model_finish` checks file, geometry and floating parts. It refuses a model that was changed after the last build, and the first version without any improvement |

Cubix starts the MCP server of the engine for the open project and asks it for its tools. The names, descriptions and parameters Qwen4 sees come from the engine itself. Tools that control GeoMeshy's own window are off by default and can be switched on under Tools.

## Safety

- The engine gets one folder: `Documents/Cubix/3D/<name>`. It runs without your search path and with its own settings folder.
- Scripts cannot open files, use the network or start programs. They can import other scripts; Cubix refuses imports from outside the project folder, because the engine would follow them.
- A modelling chat has no commands, no network and no other MCP servers.
- This is a fixed set of allowed functions, not a sandbox of Windows: the program runs with the rights of your account.
- A build that takes longer than five minutes is stopped.

## Limits

- Everything is made from code. Clear shapes turn out best. Creatures and people stay stylized, faces are simplified.
- The result depends on Qwen4. Expect to ask for one or two improvements.
- Foreign models lose their textures, skeleton and animations when they are opened for editing. The geometry and plain colors stay.
- Textures of Material Maker are projected from the side each surface faces. Seams are visible on round shapes. They belong to one version: a new build starts without them. They are only part of GLB files.
- The engine has 1,188 materials of its own, which are baked into the model. It cannot use picture files as textures itself.
- OBJ holds no skeleton, animation or texture. STL holds only geometry.
- Skeletons and animations are possible in GLB when the script defines them. There is no automatic rigging of foreign models.
- Unity needs the free package glTFast to open GLB files. Levels of detail and collision shapes are separate files for Unity and Unreal Engine.
- Unreal Engine ignores colors stored per vertex. In UEFN check the materials after the import.

## Tests

Run on 1 January 2027 with the real Qwen4 and the real engine in the packaged app, on an RTX 4060 Ti with 16 GB.

| Task | Time | Versions | Result |
| --- | --- | --- | --- |
| Sword | 9 min | 5 | good, small gaps in the geometry |
| Robot, 1.8 m | 8 min | 3 | good, hands are plain blocks |
| Watchtower | 8 min | 2 | good, masonry from Material Maker, the wood is too orange |
| Stone well with a stone made in Material Maker | 5 min | 2 | good. In a first run three posts stood together, since then there is a hint for Qwen4 |
| Wheelbarrow from separate parts | 4 min | 2 | good, a small gap between supports and feet |
| Existing crate improved | 4 min | 3 | very good: planks, metal handle, the shape is kept |
| Island with trees | 5 min | 5 | good, 26 m instead of 20 m wide, the pond is hard to see |
| Small dragon | 13 min | 7 | good, with a scale texture made by Qwen4 itself; the wings are plain plates, the tail is a little lumpy. Two earlier runs were not finished within 12 minutes, the causes are fixed |

Also checked: opening OBJ and GLB files, all seven exports and reading them back, going back to a version, choosing a part by clicking, tools switched on and off, textures inside the exported GLB, and that scripts cannot import files from outside the project.

Not checked: importing the files into Unreal Engine, UEFN, Unity or Godot, rigged characters and models built from a picture with Qwen4.

## Building the engine

`node scripts/build-geomeshy.mjs <copy of the GeoMeshy source>` builds `resources/geomeshy` from commit `a72c1dd`. It needs Rust and the Visual Studio C++ build tools. Licenses of the engine, of its 64 packages, of three.js and of the human base mesh (CC0) are in the same folder.
