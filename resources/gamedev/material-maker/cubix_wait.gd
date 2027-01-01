extends Node
# Added by Cubix, not part of Material Maker. Material Maker 1.8 creates its rendering device on a
# worker thread, but its command line export does not wait for it and crashes (upstream issue 1675).
# This autoload runs before the main scene and blocks until the device exists.

func _ready() -> void:
	var args := OS.get_cmdline_args()
	if not ("--export-material" in args):
		return
	var renderer := get_node_or_null("/root/mm_renderer")
	var start := Time.get_ticks_msec()
	while renderer != null and renderer.rendering_device == null and Time.get_ticks_msec() - start < 30000:
		OS.delay_msec(5)
