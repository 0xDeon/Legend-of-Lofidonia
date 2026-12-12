"""Fetch MakeHuman system assets (CC0) for MPFB outfit pieces. Only the official CC0 system asset pack: community
assets carry other licenses (CC-BY, CC-BY-SA, AGPL) and are never fetched here.

python tools/fetch_mh_assets.py OUT_DIR [ASSET ...]

  OUT_DIR   the pack is downloaded once to OUT_DIR/makehuman_system_assets_cc0.zip; each asset is unpacked to
            OUT_DIR/<kind>/<name>/ (its .mhclo, .obj, .mhmat and textures)
  ASSET     kind/name, e.g. clothes/male_worksuit01 or hair/short02; none: list what the pack holds

Then tools/blender/mpfb_asset.py fits an asset on the MPFB body and tools/fit_outfit.py turns it into a slot piece
(docs/models.md, "MakeHuman outfits").
"""
import os
import sys
import urllib.request
import zipfile

URL = "http://files.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip"
ZIP = "makehuman_system_assets_cc0.zip"


def main():
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    out, wanted = sys.argv[1], sys.argv[2:]
    os.makedirs(out, exist_ok=True)
    path = os.path.join(out, ZIP)
    if not os.path.exists(path):
        print("downloading", URL)
        urllib.request.urlretrieve(URL, path + ".part")
        os.replace(path + ".part", path)
    with zipfile.ZipFile(path) as z:
        names = z.namelist()
        assets = sorted({"/".join(n.split("/")[:2]) for n in names if n.count("/") >= 2 and not n.endswith("/")})
        if not wanted:
            print("\n".join(assets))
            return
        for a in wanted:
            a = a.strip("/")
            if a not in assets:
                raise SystemExit(f"{a}: not in the pack (run with no ASSET to list)")
            for n in names:
                if n.startswith(a + "/") and not n.endswith("/"):
                    dest = os.path.join(out, *n.split("/"))
                    os.makedirs(os.path.dirname(dest), exist_ok=True)
                    with z.open(n) as src, open(dest, "wb") as f:
                        f.write(src.read())
            print("unpacked", a)


if __name__ == "__main__":
    main()
