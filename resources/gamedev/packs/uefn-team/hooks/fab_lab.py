"""Cubix stand-in for fab_lab.py of the UEFN team. The Fab checks keep their notes about a product outside of the product.
The original also starts a console with a background server, which Cubix replaces; only the folder for the notes is needed."""
import json, os, re, sys, tempfile


def lab_dir(root):
    base = os.environ.get("CUBIX_STUDIO") or os.path.join(tempfile.gettempdir(), "cubix-studio")
    return os.path.join(base, "fab", re.sub(r"[^\w.-]+", "_", os.path.basename(os.path.abspath(root))) or "product")


def ensure_lab(root):
    lab = lab_dir(root)
    for sub in (("CubixTeam", "logs"), ("CubixTeam", "docs", "lessons")):
        os.makedirs(os.path.join(lab, *sub), exist_ok=True)
    meta = os.path.join(lab, "product.json")
    if not os.path.isfile(meta):
        with open(meta, "w", encoding="utf-8") as f:
            json.dump({"name": os.path.basename(os.path.abspath(root)), "project": os.path.abspath(root), "kind": "fab"}, f, indent=2)
    return lab


if __name__ == "__main__":
    sys.exit("The lab console is not part of Cubix. Use fab_checklist.py and fab_pack.py.")
